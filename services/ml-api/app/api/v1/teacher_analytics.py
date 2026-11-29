"""FastAPI Router for teacher dashboard, student roster, student detail, courses, and reports telemetry."""

from __future__ import annotations

import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import AuthenticatedUser, require_role
from app.repositories.teacher_repository import TeacherRepository
from app.schemas.teacher_analytics import (
    TeacherCourseDetail,
    TeacherDashboardResponse,
    TeacherReportsResponse,
    TeacherStudentDetailResponse,
    TeacherStudentRecord,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/teacher", tags=["Analítica y Gestión Docente"])


def get_teacher_repo() -> TeacherRepository:
    """Dependency injection for TeacherRepository using global database pool."""
    from app.content_generation.infrastructure.database import _POOL

    if _POOL is None or getattr(_POOL, "_closed", True):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/database-unavailable",
                "title": "Servicio no disponible",
                "status": 503,
                "detail": "El pool de conexiones a PostgreSQL no está disponible.",
                "code": "DATABASE_UNAVAILABLE",
            },
        )
    return TeacherRepository(pool=_POOL)


def _handle_teacher_access_error(exc: Exception) -> HTTPException:
    """Translate repository access errors to non-leaking RFC 7807 HTTP responses."""
    if isinstance(exc, PermissionError):
        return HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso no autorizado",
                "status": 403,
                "detail": str(exc),
                "code": "FORBIDDEN_TEACHER_ACCESS",
            },
        )
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={
            "type": "https://api.plataformamicro.edu.pe/errors/not-found",
            "title": "Recurso no encontrado",
            "status": 404,
            "detail": str(exc),
            "code": "TEACHER_RESOURCE_NOT_FOUND",
        },
    )


@router.get(
    "/dashboard",
    response_model=TeacherDashboardResponse,
    summary="Consultar métricas agregadas del panel docente",
)
async def get_teacher_dashboard(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("teacher", "admin", "super_admin"))
    ],
    repo: Annotated[TeacherRepository, Depends(get_teacher_repo)],
    section_id: Annotated[UUID | None, Query(description="Filtrar por sección")] = None,
) -> TeacherDashboardResponse:
    """Retrieve KPIs, proficiency distribution, adaptive cycle telemetry, and section statistics for teacher."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        user_uuid = UUID(current_user.user_id)
        return await repo.get_teacher_dashboard(
            tenant_id=tenant_uuid,
            teacher_id=user_uuid,
            role=current_user.role,
            section_id=section_id,
        )
    except (KeyError, PermissionError) as e:
        raise _handle_teacher_access_error(e) from e


@router.get(
    "/courses",
    response_model=list[TeacherCourseDetail],
    summary="Listar cursos asignados al docente con secciones, unidades y KCs",
)
async def get_teacher_courses(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("teacher", "admin", "super_admin"))
    ],
    repo: Annotated[TeacherRepository, Depends(get_teacher_repo)],
) -> list[TeacherCourseDetail]:
    """Retrieve courses assigned to the teacher with full curricular tree."""
    tenant_uuid = UUID(current_user.tenant_id)
    user_uuid = UUID(current_user.user_id)
    return await repo.get_teacher_courses(
        tenant_id=tenant_uuid,
        teacher_id=user_uuid,
        role=current_user.role,
    )


@router.get(
    "/students",
    response_model=list[TeacherStudentRecord],
    summary="Directorio de estudiantes de las secciones asignadas al docente",
)
async def get_teacher_students(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("teacher", "admin", "super_admin"))
    ],
    repo: Annotated[TeacherRepository, Depends(get_teacher_repo)],
    section_id: Annotated[UUID | None, Query(description="Filtrar por sección")] = None,
    search: Annotated[str | None, Query(description="Búsqueda por nombre o código")] = None,
) -> list[TeacherStudentRecord]:
    """Retrieve student roster for teacher's sections without exposing PII."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        user_uuid = UUID(current_user.user_id)
        return await repo.get_teacher_students(
            tenant_id=tenant_uuid,
            teacher_id=user_uuid,
            role=current_user.role,
            section_id=section_id,
            search=search,
        )
    except (KeyError, PermissionError) as e:
        raise _handle_teacher_access_error(e) from e


@router.get(
    "/students/{student_id}",
    response_model=TeacherStudentDetailResponse,
    summary="Seguimiento detallado de un estudiante autorizado por sección docente",
)
async def get_teacher_student_detail(
    student_id: UUID,
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("teacher", "admin", "super_admin"))
    ],
    repo: Annotated[TeacherRepository, Depends(get_teacher_repo)],
    section_id: Annotated[UUID | None, Query(description="Filtrar por sección asignada")] = None,
) -> TeacherStudentDetailResponse:
    """Retrieve authorized student's observed performance, attempts, KCs, reviews, and predictive estimates."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        user_uuid = UUID(current_user.user_id)
        return await repo.get_teacher_student_detail(
            tenant_id=tenant_uuid,
            teacher_id=user_uuid,
            role=current_user.role,
            student_id=student_id,
            section_id=section_id,
        )
    except (KeyError, PermissionError) as e:
        raise _handle_teacher_access_error(e) from e


@router.get(
    "/reports",
    response_model=TeacherReportsResponse,
    summary="Reportes avanzados de retención, mapa de calor, muestra y ciclo adaptativo",
)
async def get_teacher_reports(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("teacher", "admin", "super_admin"))
    ],
    repo: Annotated[TeacherRepository, Depends(get_teacher_repo)],
    section_id: Annotated[UUID | None, Query(description="Filtrar por sección")] = None,
    course_id: Annotated[UUID | None, Query(description="Filtrar por curso")] = None,
) -> TeacherReportsResponse:
    """Retrieve telemetry report, sample-size metadata, observed vs predictive breakdown, and adaptive tracking."""
    try:
        tenant_uuid = UUID(current_user.tenant_id)
        user_uuid = UUID(current_user.user_id)
        return await repo.get_teacher_reports(
            tenant_id=tenant_uuid,
            teacher_id=user_uuid,
            role=current_user.role,
            section_id=section_id,
            course_id=course_id,
        )
    except (KeyError, PermissionError) as e:
        raise _handle_teacher_access_error(e) from e
