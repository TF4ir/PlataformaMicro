"""FastAPI Router for Student Learning Flow, Attempts, and Answer Events (Milestone M4)."""

import asyncio
import logging
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.adaptation.adaptation_engine import AdaptationEngine
from app.adaptation.study_guard import fetch_student_study_guard
from app.core.auth import AuthenticatedUser, require_role
from app.core.config import settings
from app.prediction.inference_service import RetentionInferenceService
from app.repositories.learning_repository import LearningRepository
from app.schemas.activities import AttemptStatus
from app.schemas.learning import (
    AdaptationProcessSummary,
    AttemptEvaluationSummary,
    AttemptResultsResponse,
    RecoverAdaptationResponse,
    StartAttemptRequest,
    StartAttemptResponse,
    StudentActivityDetail,
    StudentActivityListItem,
    StudentCourseItem,
    StudentDashboardResponse,
    StudentProgressDetailResponse,
    SubmitAnswerRequest,
    SubmitAnswerResponse,
    SubmitAttemptResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="", tags=["Flujo de Aprendizaje del Estudiante"])


def get_learning_repo() -> LearningRepository:
    """Dependency injection for LearningRepository using current database pool."""
    from app.content_generation.infrastructure.database import _POOL

    if _POOL is None or getattr(_POOL, "_closed", True):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/database-unavailable",
                "title": "Base de datos no disponible",
                "status": 503,
                "detail": "El pool de conexiones a PostgreSQL no está inicializado.",
                "code": "DATABASE_UNAVAILABLE",
            },
        )
    return LearningRepository(pool=_POOL)


def get_db_pool() -> asyncpg.Pool:
    """Dependency injection for database pool."""
    from app.content_generation.infrastructure.database import _POOL

    if _POOL is None or getattr(_POOL, "_closed", True):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/database-unavailable",
                "title": "Base de datos no disponible",
                "status": 503,
                "detail": "El pool de conexiones a PostgreSQL no está inicializado.",
                "code": "DATABASE_UNAVAILABLE",
            },
        )
    return _POOL


def get_inference_service() -> RetentionInferenceService:
    return RetentionInferenceService()


def get_adaptation_engine() -> AdaptationEngine:
    return AdaptationEngine()


async def _maybe_refresh_dashboard_decay(
    pool: asyncpg.Pool,
    tenant_id: UUID,
    student_id: UUID,
    inference_service: RetentionInferenceService,
    adaptation_engine: AdaptationEngine,
) -> None:
    """Non-blocking retention decay refresh on dashboard open (GE only, outside quarantine).

    Only executes when:
    1. Student belongs to experimental arm, pilot has started, and no quarantine is active.
    2. Student has >= 1 eligible retrieval answer event (excluding O1/O2/relearning).
    3. Latest prediction is missing or older than settings.DASHBOARD_DECAY_REFRESH_MINUTES.
    """
    try:
        async with asyncio.timeout(settings.DASHBOARD_DECAY_TIMEOUT_SECONDS):
            async with pool.acquire() as conn:
                guard = await fetch_student_study_guard(conn, tenant_id, student_id)
                if not guard.adaptation_allowed:
                    return

                needs_refresh = await conn.fetchval(
                    """
                    SELECT
                        EXISTS (
                            SELECT 1
                            FROM answer_events ae
                            LEFT JOIN activities a ON a.id = ae.activity_id
                            WHERE ae.student_id = $1
                              AND ae.tenant_id = $2
                              AND COALESCE(a.activity_type::text, '') NOT IN ('delayed_assessment', 'immediate_assessment', 'relearning')
                            GROUP BY ae.knowledge_component_id
                            HAVING COUNT(*) >= 3
                               AND MAX(ae.event_timestamp) <= now() - make_interval(mins => $3)
                        )
                        AND NOT EXISTS (
                            SELECT 1
                            FROM predictions p
                            WHERE p.student_id = $1
                              AND p.tenant_id = $2
                              AND p.created_at >= now() - make_interval(mins => $3)
                        );
                    """,
                    student_id,
                    tenant_id,
                    int(settings.DASHBOARD_DECAY_REFRESH_MINUTES),
                )
                if not needs_refresh:
                    return

            async with pool.acquire() as lock_conn, lock_conn.transaction():
                await lock_conn.execute(
                    "SELECT pg_advisory_xact_lock(hashtext($1))",
                    f"dashboard_decay_{student_id}",
                )
                profile = await inference_service.get_student_retention_profile(
                    pool=pool,
                    student_id=student_id,
                    tenant_id=tenant_id,
                    tau=settings.DEFAULT_TAU_THRESHOLD,
                    persist_predictions=True,
                )
                if profile.kcs:
                    await adaptation_engine.evaluate_and_generate_recommendations(
                        pool=pool,
                        student_id=student_id,
                        tenant_id=tenant_id,
                        retention_predictions=profile.kcs,
                        tau=settings.DEFAULT_TAU_THRESHOLD,
                    )
    except TimeoutError:
        logger.warning(
            "Dashboard decay refresh timed out (%.1fs) for student %s",
            settings.DASHBOARD_DECAY_TIMEOUT_SECONDS,
            student_id,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "Non-blocking dashboard decay refresh skipped for student %s: %s",
            student_id,
            exc,
        )


@router.get(
    "/learning/student/dashboard",
    response_model=StudentDashboardResponse,
    summary="Resumen consolidado para el dashboard del estudiante (alias)",
)
@router.get(
    "/students/me/dashboard",
    response_model=StudentDashboardResponse,
    summary="Resumen consolidado para el dashboard del estudiante",
)
async def get_student_dashboard(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    inference_service: Annotated[RetentionInferenceService, Depends(get_inference_service)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
) -> StudentDashboardResponse:
    """Retrieve enrolled courses, upcoming reviews, objective analytics, and recent activities."""
    tenant_uuid = UUID(current_user.tenant_id)
    student_uuid = UUID(current_user.user_id)
    await _maybe_refresh_dashboard_decay(
        pool=pool,
        tenant_id=tenant_uuid,
        student_id=student_uuid,
        inference_service=inference_service,
        adaptation_engine=adaptation_engine,
    )
    return await repo.get_student_dashboard(
        tenant_id=tenant_uuid,
        student_id=student_uuid,
    )


@router.get(
    "/learning/student/progress",
    response_model=StudentProgressDetailResponse,
    summary="Detalle de progreso del estudiante separando observación vs retención (alias)",
)
@router.get(
    "/students/me/progress",
    response_model=StudentProgressDetailResponse,
    summary="Detalle de progreso del estudiante separando observación vs retención",
)
async def get_student_progress(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
) -> StudentProgressDetailResponse:
    """Retrieve score evolution, KC mastery breakdown, and historical quiz attempts."""
    tenant_uuid = UUID(current_user.tenant_id)
    student_uuid = UUID(current_user.user_id)
    return await repo.get_student_progress(
        tenant_id=tenant_uuid,
        student_id=student_uuid,
    )


@router.get(
    "/students/me/courses",
    response_model=list[StudentCourseItem],
    summary="Listar cursos matriculados del estudiante",
)
async def list_student_courses(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
) -> list[StudentCourseItem]:
    """Retrieve enrolled courses and assigned sections for the authenticated student."""
    tenant_uuid = UUID(current_user.tenant_id)
    student_uuid = UUID(current_user.user_id)
    return await repo.list_student_courses(
        tenant_id=tenant_uuid,
        student_id=student_uuid,
    )


@router.get(
    "/students/me/activities",
    response_model=list[StudentActivityListItem],
    summary="Listar actividades asignadas al estudiante",
)
async def list_student_activities(
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
) -> list[StudentActivityListItem]:
    """Retrieve published activities assigned to student's enrolled sections."""
    tenant_uuid = UUID(current_user.tenant_id)
    student_uuid = UUID(current_user.user_id)
    return await repo.list_student_activities(
        tenant_id=tenant_uuid,
        student_id=student_uuid,
    )


@router.get(
    "/students/me/activities/{activity_id}",
    response_model=StudentActivityDetail,
    summary="Obtener cuestionario seguro para el estudiante",
)
async def get_student_activity(
    activity_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
) -> StudentActivityDetail:
    """Retrieve sanitized activity questions without leaking answers or teacher explanations."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        student_uuid = UUID(current_user.user_id)
        return await repo.get_student_activity_detail(
            tenant_id=tenant_uuid,
            student_id=student_uuid,
            activity_id=activity_id,
        )
    except KeyError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Actividad no disponible",
                "status": 404,
                "detail": str(e),
                "code": "ACTIVITY_NOT_FOUND_OR_ENROLLED",
            },
        ) from e
    except PermissionError as e:
        msg = str(e)
        err_code = "ACTIVITY_NOT_ACCESSIBLE"
        if "ACTIVITY_NOT_YET_AVAILABLE" in msg:
            err_code = "ACTIVITY_NOT_YET_AVAILABLE"
        elif "QUARANTINE_ACTIVE" in msg:
            err_code = "QUARANTINE_ACTIVE"
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso no permitido",
                "status": 403,
                "detail": msg,
                "code": err_code,
            },
        ) from e


@router.post(
    "/students/me/activities/{activity_id}/attempts",
    response_model=StartAttemptResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Iniciar o reanudar intento de actividad",
)
async def start_attempt(
    activity_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
    payload: StartAttemptRequest | None = None,
    x_idempotency_key: Annotated[UUID | None, Header(alias="X-Idempotency-Key")] = None,
) -> StartAttemptResponse:
    """Safely start a new attempt or return the existing in-progress attempt."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        student_uuid = UUID(current_user.user_id)
        idempotency_uuid = x_idempotency_key or (payload.idempotency_key if payload else None)
        origin_val = payload.origin if payload else None
        rec_uuid = payload.recommendation_id if payload else None

        return await repo.start_attempt(
            tenant_id=tenant_uuid,
            student_id=student_uuid,
            activity_id=activity_id,
            idempotency_key=idempotency_uuid,
            origin=origin_val,
            recommendation_id=rec_uuid,
        )
    except KeyError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Recurso no encontrado",
                "status": 404,
                "detail": str(e),
                "code": "RESOURCE_NOT_FOUND",
            },
        ) from e
    except PermissionError as e:
        msg = str(e)
        if "RELEARNING_CRITERION_ALREADY_MET" in msg:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                    "title": "Criterio de dominio ya alcanzado",
                    "status": 409,
                    "detail": msg,
                    "code": "RELEARNING_CRITERION_ALREADY_MET",
                },
            ) from e
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Intento no permitido",
                "status": 403,
                "detail": msg,
                "code": "ATTEMPT_NOT_PERMITTED",
            },
        ) from e
    except ValueError as e:
        msg = str(e)
        err_code = "QUARANTINE_ACTIVE" if "QUARANTINE_ACTIVE" in msg else "ACTIVITY_SCHEDULE_ERROR"
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/validation-error",
                "title": "Error de disponibilidad o validación",
                "status": 422,
                "detail": msg,
                "code": err_code,
            },
        ) from e


@router.post(
    "/students/me/attempts/{attempt_id}/answers",
    response_model=SubmitAnswerResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar respuesta y evaluar (answer_events inmutable)",
)
@router.post(
    "/learning/attempts/{attempt_id}/answers",
    response_model=SubmitAnswerResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar respuesta (ruta canónica ADR-0003)",
)
async def submit_answer(
    attempt_id: UUID,
    payload: SubmitAnswerRequest,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
    x_idempotency_key: Annotated[UUID | None, Header(alias="X-Idempotency-Key")] = None,
) -> SubmitAnswerResponse:
    """Record student response in append-only answer_events table with backend validation of correctness."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        student_uuid = UUID(current_user.user_id)
        if x_idempotency_key and not payload.idempotency_key:
            payload.idempotency_key = x_idempotency_key

        return await repo.record_answer(
            tenant_id=tenant_uuid,
            student_id=student_uuid,
            attempt_id=attempt_id,
            payload=payload,
        )
    except KeyError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Intento no encontrado",
                "status": 404,
                "detail": str(e),
                "code": "ATTEMPT_NOT_FOUND",
            },
        ) from e
    except ValueError as e:
        msg = str(e)
        status_to_use = (
            status.HTTP_409_CONFLICT
            if ("already completed" in msg or "TIME_LIMIT_EXCEEDED" in msg)
            else status.HTTP_422_UNPROCESSABLE_CONTENT
        )
        err_code = "TIME_LIMIT_EXCEEDED" if "TIME_LIMIT_EXCEEDED" in msg else "ANSWER_VALIDATION_ERROR"
        raise HTTPException(
            status_code=status_to_use,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/validation-error",
                "title": "Error de validación de respuesta",
                "status": status_to_use,
                "detail": msg,
                "code": err_code,
            },
        ) from e


@router.post(
    "/students/me/attempts/{attempt_id}/submit",
    response_model=SubmitAttemptResponse,
    summary="Finalizar y calificar intento de actividad",
)
async def submit_attempt(
    attempt_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    inference_service: Annotated[RetentionInferenceService, Depends(get_inference_service)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
) -> SubmitAttemptResponse:
    """Finalize the attempt (Phase A commit), evaluate total score, seal session,
    and trigger Phase B adaptive processing under student transaction serialization."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        student_uuid = UUID(current_user.user_id)

        # Phase A (critical commit in repository)
        result = await repo.submit_attempt(
            tenant_id=tenant_uuid,
            student_id=student_uuid,
            attempt_id=attempt_id,
        )

        # Phase B: run adaptation if adaptation is pending
        if result.adaptation and result.adaptation.status == "pending":
            async with pool.acquire() as lock_conn, lock_conn.transaction():
                await lock_conn.execute(
                    "SELECT pg_advisory_xact_lock(hashtext($1))",
                    f"adaptation_recovery_{student_uuid}",
                )
                fresh = await lock_conn.fetchrow(
                    "SELECT adaptation_status::text, adaptation_updated_at FROM quiz_attempts WHERE id = $1",
                    attempt_id,
                )
                if fresh and fresh["adaptation_status"] == "completed":
                    result.adaptation = AdaptationProcessSummary(
                        status="completed",
                        recoverable=False,
                        updated_at=fresh["adaptation_updated_at"],
                    )
                else:
                    adapt_res = await _execute_phase_b_adaptation(
                        pool=pool,
                        tenant_id=tenant_uuid,
                        student_id=student_uuid,
                        attempt_id=attempt_id,
                        inference_service=inference_service,
                        adaptation_engine=adaptation_engine,
                    )
                    result.adaptation = adapt_res

        return result
    except KeyError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Intento no encontrado",
                "status": 404,
                "detail": str(e),
                "code": "ATTEMPT_NOT_FOUND",
            },
        ) from e


async def _execute_phase_b_adaptation(
    pool: asyncpg.Pool,
    tenant_id: UUID,
    student_id: UUID,
    attempt_id: UUID,
    inference_service: RetentionInferenceService,
    adaptation_engine: AdaptationEngine,
    timeout_seconds: float = 5.0,
) -> AdaptationProcessSummary:
    """Execute predictive inference, knowledge state updates, and adaptive recommendations under timeout.

    Guarantees that failures in Phase B never rollback Phase A (the attempt completion and answer events).
    """
    try:
        async with asyncio.timeout(timeout_seconds):
            profile = await inference_service.get_student_retention_profile(
                pool=pool,
                student_id=student_id,
                tenant_id=tenant_id,
                tau=settings.DEFAULT_TAU_THRESHOLD,
                persist_predictions=True,
            )
            new_recs_count = 0
            if profile.kcs:
                eval_resp = await adaptation_engine.evaluate_and_generate_recommendations(
                    pool=pool,
                    student_id=student_id,
                    tenant_id=tenant_id,
                    retention_predictions=profile.kcs,
                    tau=settings.DEFAULT_TAU_THRESHOLD,
                )
                new_recs_count = eval_resp.recommendations_created

            now = datetime.now(UTC)
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    UPDATE quiz_attempts
                    SET adaptation_status = 'completed'::adaptation_status_enum,
                        adaptation_error_code = NULL,
                        adaptation_updated_at = $1
                    WHERE id = $2;
                    """,
                    now,
                    attempt_id,
                )

            return AdaptationProcessSummary(
                status="completed",
                recoverable=False,
                error_code=None,
                new_recommendations_count=new_recs_count,
                updated_at=now,
            )

    except TimeoutError:
        logger.warning("Adaptation Phase B timed out (%.1fs) for attempt %s", timeout_seconds, attempt_id)
        now = datetime.now(UTC)
        error_code = "INFERENCE_TIMEOUT"
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    UPDATE quiz_attempts
                    SET adaptation_status = 'failed'::adaptation_status_enum,
                        adaptation_error_code = $1,
                        adaptation_updated_at = $2
                    WHERE id = $3;
                    """,
                    error_code,
                    now,
                    attempt_id,
                )
        except Exception as exc:  # noqa: BLE001
            logger.error("Failed to persist adaptation failure state: %s", exc)

        return AdaptationProcessSummary(
            status="failed",
            recoverable=True,
            error_code=error_code,
            new_recommendations_count=0,
            updated_at=now,
        )

    except Exception as exc:  # noqa: BLE001
        logger.warning("Adaptation Phase B failed for attempt %s: %s", attempt_id, exc)
        now = datetime.now(UTC)
        error_code = "ADAPTATION_ERROR"
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    UPDATE quiz_attempts
                    SET adaptation_status = 'failed'::adaptation_status_enum,
                        adaptation_error_code = $1,
                        adaptation_updated_at = $2
                    WHERE id = $3;
                    """,
                    error_code,
                    now,
                    attempt_id,
                )
        except Exception as e:  # noqa: BLE001
            logger.error("Failed to persist adaptation failure state: %s", e)

        return AdaptationProcessSummary(
            status="failed",
            recoverable=True,
            error_code=error_code,
            new_recommendations_count=0,
            updated_at=now,
        )


@router.post(
    "/students/me/attempts/{attempt_id}/recover-adaptation",
    response_model=RecoverAdaptationResponse,
    summary="Recuperar procesamiento adaptativo de un intento completado",
)
async def recover_attempt_adaptation(
    attempt_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_role("student"))],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    inference_service: Annotated[RetentionInferenceService, Depends(get_inference_service)],
    adaptation_engine: Annotated[AdaptationEngine, Depends(get_adaptation_engine)],
) -> RecoverAdaptationResponse:
    """Recover adaptive processing for a completed quiz attempt whose Phase B was pending or failed."""
    tenant_uuid = UUID(current_user.tenant_id)
    student_uuid = UUID(current_user.user_id)

    async with pool.acquire() as conn:
        attempt = await conn.fetchrow(
            """
            SELECT id, activity_id, status::text, score, total_questions, correct_answers,
                   started_at, completed_at, adaptation_status::text, adaptation_error_code,
                   adaptation_updated_at, recommendation_id
            FROM quiz_attempts
            WHERE id = $1 AND student_id = $2 AND tenant_id = $3;
            """,
            attempt_id,
            student_uuid,
            tenant_uuid,
        )

    if not attempt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Intento no encontrado",
                "status": 404,
                "detail": f"Attempt {attempt_id} not found or not owned by student.",
                "code": "ATTEMPT_NOT_FOUND",
            },
        )

    if attempt["status"] != "completed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": "Intento no completado",
                "status": 409,
                "detail": "Solo intentos completados pueden recuperar su procesamiento adaptativo.",
                "code": "ATTEMPT_NOT_COMPLETED",
            },
        )

    dur = None
    if attempt["started_at"] and attempt["completed_at"]:
        dur = max(0, int((attempt["completed_at"] - attempt["started_at"]).total_seconds()))
    eval_summary = AttemptEvaluationSummary(
        score=float(attempt["score"] or 0.0),
        correct_answers=attempt["correct_answers"] or 0,
        total_questions=attempt["total_questions"] or 0,
        duration_seconds=dur,
        completed_at=attempt["completed_at"] or datetime.now(UTC),
    )

    # Check if already completed
    if attempt["adaptation_status"] == "completed":
        return RecoverAdaptationResponse(
            attempt_id=attempt["id"],
            status=AttemptStatus.COMPLETED,
            evaluation=eval_summary,
            recommendation_transition=None,
            adaptation=AdaptationProcessSummary(
                status="completed",
                recoverable=False,
                error_code=None,
                new_recommendations_count=0,
                updated_at=attempt["adaptation_updated_at"],
            ),
            already_completed=True,
        )

    # Double-checked locking with student transaction advisory lock
    async with pool.acquire() as lock_conn, lock_conn.transaction():
        await lock_conn.execute(
            "SELECT pg_advisory_xact_lock(hashtext($1))",
            f"adaptation_recovery_{student_uuid}",
        )
        fresh = await lock_conn.fetchrow(
            "SELECT adaptation_status::text, adaptation_updated_at FROM quiz_attempts WHERE id = $1;",
            attempt_id,
        )
        if fresh and fresh["adaptation_status"] == "completed":
            return RecoverAdaptationResponse(
                attempt_id=attempt["id"],
                status=AttemptStatus.COMPLETED,
                evaluation=eval_summary,
                recommendation_transition=None,
                adaptation=AdaptationProcessSummary(
                    status="completed",
                    recoverable=False,
                    error_code=None,
                    new_recommendations_count=0,
                    updated_at=fresh["adaptation_updated_at"],
                ),
                already_completed=True,
            )

        adapt_proc = await _execute_phase_b_adaptation(
            pool=pool,
            tenant_id=tenant_uuid,
            student_id=student_uuid,
            attempt_id=attempt_id,
            inference_service=inference_service,
            adaptation_engine=adaptation_engine,
        )

        return RecoverAdaptationResponse(
            attempt_id=attempt["id"],
            status=AttemptStatus.COMPLETED,
            evaluation=eval_summary,
            recommendation_transition=None,
            adaptation=adapt_proc,
            already_completed=False,
        )


@router.get(
    "/students/me/attempts/{attempt_id}/results",
    response_model=AttemptResultsResponse,
    summary="Consultar resultados y retroalimentación del intento",
)
async def get_attempt_results(
    attempt_id: UUID,
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("student", "teacher", "admin", "super_admin"))
    ],
    repo: Annotated[LearningRepository, Depends(get_learning_repo)],
) -> AttemptResultsResponse:
    """Retrieve full attempt results including question review and Knowledge Component breakdown."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        user_uuid = UUID(current_user.user_id)
        return await repo.get_attempt_results(
            tenant_id=tenant_uuid,
            user_id=user_uuid,
            role=current_user.role,
            attempt_id=attempt_id,
        )
    except KeyError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Intento no encontrado",
                "status": 404,
                "detail": str(e),
                "code": "ATTEMPT_NOT_FOUND",
            },
        ) from e
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso prohibido",
                "status": 403,
                "detail": str(e),
                "code": "FORBIDDEN_ATTEMPT_ACCESS",
            },
        ) from e
