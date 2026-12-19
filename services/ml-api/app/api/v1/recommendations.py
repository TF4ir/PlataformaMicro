"""FastAPI router for student retention inference and adaptive recommendations."""

from __future__ import annotations

import logging
from datetime import UTC
from typing import Annotated
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.adaptation.adaptation_engine import AdaptationEngine
from app.adaptation.study_guard import fetch_student_study_guard
from app.core.auth import AuthenticatedUser, require_role
from app.prediction.inference_service import RetentionInferenceService
from app.schemas.adaptation import (
    AdaptationEvaluationResponse,
    CompleteRecommendationResponse,
    RecommendationItemResponse,
    RecommendationStartRequest,
    RecommendationStartResponse,
    RecommendationStatusEnum,
)
from app.schemas.prediction import StudentRetentionSummaryResponse

logger = logging.getLogger(__name__)

router = APIRouter(prefix="", tags=["Recomendaciones y Retención Adaptativa"])


def get_db_pool() -> asyncpg.Pool:
    """Dependency injection for asyncpg pool."""
    from app.content_generation.infrastructure.database import _POOL

    if _POOL is None or getattr(_POOL, "_closed", True):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database connection pool is unavailable.",
        )
    return _POOL


def get_inference_service() -> RetentionInferenceService:
    return RetentionInferenceService()


def get_adaptation_engine() -> AdaptationEngine:
    return AdaptationEngine()


@router.get(
    "/students/me/retention",
    response_model=StudentRetentionSummaryResponse,
    summary="Consultar estimaciones de retención del estudiante autenticado",
)
async def get_my_retention(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student", "admin", "super_admin"))],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    inference_service: Annotated[RetentionInferenceService, Depends(get_inference_service)],
    knowledge_component_id: Annotated[UUID | None, Query(description="Filtrar por KC específico")] = None,
    tau: Annotated[float, Query(ge=0.10, le=0.99, description="Umbral de retención crítico")] = 0.650,
) -> StudentRetentionSummaryResponse:
    """Retorna las probabilidades de retención temporal estimadas para los KCs del estudiante."""
    user_uuid = UUID(current_user.user_id)
    tenant_uuid = UUID(current_user.tenant_id)
    return await inference_service.get_student_retention_profile(
        pool=pool,
        student_id=user_uuid,
        tenant_id=tenant_uuid,
        knowledge_component_id=knowledge_component_id,
        tau=tau,
        persist_predictions=True,
    )


@router.get(
    "/students/me/recommendations",
    response_model=list[RecommendationItemResponse],
    summary="Listar recomendaciones activas del estudiante autenticado",
)
async def get_my_recommendations(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student", "admin", "super_admin"))],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
    include_completed: Annotated[bool, Query(description="Incluir recomendaciones ya completadas")] = False,
    include_expired: Annotated[bool, Query(description="Incluir recomendaciones expiradas")] = False,
) -> list[RecommendationItemResponse]:
    """Retorna las recomendaciones de repaso espaciado asignadas al estudiante autenticado."""
    user_uuid = UUID(current_user.user_id)
    tenant_uuid = UUID(current_user.tenant_id)
    return await adaptation_engine.get_active_recommendations(
        pool=pool,
        student_id=user_uuid,
        tenant_id=tenant_uuid,
        include_completed=include_completed,
        include_expired=include_expired,
    )


@router.post(
    "/students/me/recommendations/evaluate",
    response_model=AdaptationEvaluationResponse,
    summary="Evaluar estado de retención y programar recomendaciones adaptativas",
)
async def evaluate_my_recommendations(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student", "admin", "super_admin"))],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    inference_service: Annotated[RetentionInferenceService, Depends(get_inference_service)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
    tau: Annotated[float, Query(ge=0.10, le=0.99, description="Umbral crítico de retención")] = 0.650,
) -> AdaptationEvaluationResponse:
    """Evalúa los KCs del estudiante y genera recomendaciones respetando el cooldown anti-fatiga de 24h."""
    from datetime import datetime

    user_uuid = UUID(current_user.user_id)
    tenant_uuid = UUID(current_user.tenant_id)

    async with pool.acquire() as conn:
        guard = await fetch_student_study_guard(conn, tenant_uuid, user_uuid)
        if not guard.adaptation_allowed:
            return AdaptationEvaluationResponse(
                student_id=user_uuid,
                evaluated_at=datetime.now(UTC),
                decisions=[],
                recommendations_created=0,
            )

    # 1. Infer retention states
    profile = await inference_service.get_student_retention_profile(
        pool=pool,
        student_id=user_uuid,
        tenant_id=tenant_uuid,
        tau=tau,
        persist_predictions=True,
    )

    # 2. Adaptation policy decision
    return await adaptation_engine.evaluate_and_generate_recommendations(
        pool=pool,
        student_id=user_uuid,
        tenant_id=tenant_uuid,
        retention_predictions=profile.kcs,
        tau=tau,
    )


@router.post(
    "/students/me/recommendations/{recommendation_id}/start",
    response_model=RecommendationStartResponse,
    summary="Iniciar una recomendación de repaso espaciado",
)
async def start_my_recommendation(
    recommendation_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student", "admin", "super_admin"))],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
    payload: RecommendationStartRequest | None = None,
) -> RecommendationStartResponse:
    """Valida requisitos, disponibilidad de contenido/actividad y pasa la recomendación a in_progress."""
    user_uuid = UUID(current_user.user_id)
    tenant_uuid = UUID(current_user.tenant_id)
    try:
        res = await adaptation_engine.start_recommendation(
            pool=pool,
            recommendation_id=recommendation_id,
            student_id=user_uuid,
            tenant_id=tenant_uuid,
        )
        return RecommendationStartResponse(**res)
    except KeyError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/recommendation-not-found",
                "title": "Recomendación no encontrada",
                "status": 404,
                "detail": str(e),
                "code": "RECOMMENDATION_NOT_FOUND",
            },
        ) from e
    except ValueError as e:
        code_str = str(e)
        if code_str in ("TERMINAL_STATUS", "RECOMMENDATION_TERMINAL_STATE"):
            error_code = "RECOMMENDATION_TERMINAL_STATE"
            detail_msg = "La recomendación ya se encuentra en un estado terminal y no puede ser iniciada."
        elif code_str in ("EXPIRED", "RECOMMENDATION_EXPIRED"):
            error_code = "RECOMMENDATION_EXPIRED"
            detail_msg = "La recomendación ha expirado."
        elif code_str in ("CONTENT_UNAVAILABLE", "RECOMMENDATION_CONTENT_UNAVAILABLE"):
            error_code = "CONTENT_UNAVAILABLE"
            detail_msg = "El contenido o cuestionario requerido ya no se encuentra publicado o disponible."
        else:
            error_code = code_str
            detail_msg = str(e)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": "Conflicto al iniciar recomendación",
                "status": 409,
                "detail": detail_msg,
                "code": error_code,
            },
        ) from e


@router.post(
    "/students/me/recommendations/{recommendation_id}/complete",
    response_model=CompleteRecommendationResponse,
    summary="Registrar cumplimiento de una recomendación de repaso",
)
async def complete_my_recommendation(
    recommendation_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student", "admin", "super_admin"))],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
) -> CompleteRecommendationResponse:
    """Marca una recomendación como completada tras verificar propiedad, estado in_progress y requires_quiz == false."""
    from datetime import datetime

    user_uuid = UUID(current_user.user_id)
    tenant_uuid = UUID(current_user.tenant_id)
    now = datetime.now(UTC)

    async with pool.acquire() as conn, conn.transaction():
        rec = await conn.fetchrow(
            """
            SELECT id, status::text AS status, requires_quiz, linked_activity_id, completed_at
            FROM recommendations
            WHERE id = $1 AND student_id = $2 AND tenant_id = $3
            FOR UPDATE;
            """,
            recommendation_id,
            user_uuid,
            tenant_uuid,
        )
        if not rec:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/recommendation-not-found",
                    "title": "Recomendación no encontrada",
                    "status": 404,
                    "detail": f"No se encontró recomendación con id {recommendation_id} para el usuario activo.",
                    "code": "RECOMMENDATION_NOT_FOUND",
                },
            )

        curr_status = rec["status"]
        if curr_status == "completed":
            return CompleteRecommendationResponse(
                id=rec["id"],
                status=RecommendationStatusEnum.COMPLETED,
                completed_at=rec["completed_at"] or now,
                message="Recomendación ya completada.",
            )

        if curr_status in ("dismissed", "expired"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                    "title": "Estado terminal",
                    "status": 409,
                    "detail": f"La recomendación se encuentra en estado '{curr_status}'.",
                    "code": "RECOMMENDATION_TERMINAL_STATE",
                },
            )

        if curr_status in ("pending", "delivered"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/not-started",
                    "title": "Recomendación no iniciada",
                    "status": 409,
                    "detail": "La recomendación debe ser iniciada antes de completarse.",
                    "code": "RECOMMENDATION_NOT_STARTED",
                },
            )

        if curr_status == "in_progress":
            if rec["requires_quiz"]:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/quiz-required",
                        "title": "Cuestionario requerido",
                        "status": 409,
                        "detail": "Esta recomendación requiere completar el cuestionario asociado para finalizarse.",
                        "code": "QUIZ_REQUIRED_TO_COMPLETE",
                        "linked_activity_id": str(rec["linked_activity_id"]) if rec["linked_activity_id"] else None,
                    },
                )

            await conn.execute(
                """
                UPDATE recommendations
                SET status = 'completed'::recommendation_status_enum,
                    completed_at = $1
                WHERE id = $2;
                """,
                now,
                recommendation_id,
            )
            return CompleteRecommendationResponse(
                id=rec["id"],
                status=RecommendationStatusEnum.COMPLETED,
                completed_at=now,
                message="Recomendación completada exitosamente.",
            )

        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": "Estado no válido",
                "status": 409,
                "detail": f"Estado de recomendación no válido: {curr_status}.",
                "code": "INVALID_STATUS",
            },
        )
