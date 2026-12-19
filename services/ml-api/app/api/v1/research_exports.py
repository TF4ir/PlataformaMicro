"""Pseudonymized research export endpoints (Zero PII — Ley N.° 29733)."""

from __future__ import annotations

import csv
import io
from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.core.auth import AuthenticatedUser, require_role
from app.schemas.activities import ActivityType, AttemptStatus, StudyConditionEnum
from app.schemas.adaptation import (
    LearningOriginEnum,
    RecommendationMethodEnum,
    RecommendationStatusEnum,
)
from app.schemas.research import (
    ResearchInteractionLogRow,
    ResearchInteractionLogsExportResponse,
    ResearchRecommendationAuditRow,
    ResearchRecommendationsAuditExportResponse,
    ResearchRetentionSummaryExportResponse,
    ResearchRetentionSummaryRow,
)

router = APIRouter(prefix="/research/exports", tags=["Exportaciones de Investigación"])


def get_db_pool() -> asyncpg.Pool:
    """Dependency injection for asyncpg pool."""
    from app.content_generation.infrastructure.database import _POOL

    if _POOL is None or getattr(_POOL, "_closed", True):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database connection pool is unavailable.",
        )
    return _POOL


def _sanitize_csv_cell(value: Any) -> Any:
    """Neutralize spreadsheet formula injection while preserving numeric/boolean values."""
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, str) and value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


def _build_csv_response(rows: list[dict[str, Any]], fieldnames: list[str], filename: str) -> Response:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: _sanitize_csv_cell(row.get(k)) for k in fieldnames})
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get(
    "/interaction-logs",
    response_model=ResearchInteractionLogsExportResponse,
    responses={200: {"content": {"text/csv": {}}}},
    summary="Exportar bitácora de interacciones seudonimizada (sin PII)",
)
async def export_interaction_logs(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("researcher", "teacher", "admin", "super_admin"))
    ],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    export_format: Annotated[Literal["json", "csv"], Query(alias="format")] = "json",
    course_id: Annotated[UUID | None, Query()] = None,
    section_id: Annotated[UUID | None, Query()] = None,
    study_condition: Annotated[StudyConditionEnum | None, Query()] = None,
    from_ts: Annotated[datetime | None, Query()] = None,
    to_ts: Annotated[datetime | None, Query()] = None,
) -> Any:
    """Export rows from public.view_research_interaction_logs with strict tenant/teacher scoping."""
    tenant_uuid = UUID(current_user.tenant_id)
    user_uuid = UUID(current_user.user_id)

    where = ["v.tenant_id = $1"]
    params: list[Any] = [tenant_uuid]

    if current_user.role == "teacher":
        params.append(user_uuid)
        where.append(
            f"EXISTS (SELECT 1 FROM sections s_auth WHERE s_auth.id = v.section_id AND s_auth.teacher_id = ${len(params)})"
        )
    if course_id is not None:
        params.append(course_id)
        where.append(f"v.course_id = ${len(params)}")
    if section_id is not None:
        params.append(section_id)
        where.append(f"v.section_id = ${len(params)}")
    if study_condition is not None:
        params.append(study_condition.value)
        where.append(f"v.study_condition = ${len(params)}::study_condition_enum")
    if from_ts is not None:
        params.append(from_ts)
        where.append(f"v.event_timestamp >= ${len(params)}")
    if to_ts is not None:
        params.append(to_ts)
        where.append(f"v.event_timestamp <= ${len(params)}")

    sql = f"""
        SELECT
            v.event_id,
            v.tenant_id,
            v.student_id_pseudo,
            v.section_id,
            v.study_condition::text AS study_condition,
            v.course_id,
            v.activity_id,
            v.activity_type::text AS activity_type,
            v.attempt_id,
            v.attempt_origin::text AS attempt_origin,
            v.recommendation_id,
            v.knowledge_component_id,
            v.question_id,
            v.question_difficulty_prior::float AS question_difficulty_prior,
            v.is_correct,
            v.response_time_seconds::float AS response_time_seconds,
            v.response_time_ms,
            v.attempt_number,
            v.question_sequence,
            v.attempt_status::text AS attempt_status,
            v.criterion_met,
            v.event_timestamp,
            v.model_version,
            v.predicted_recall_probability::float AS predicted_recall_probability,
            v.predicted_forgetting_risk::float AS predicted_forgetting_risk
        FROM public.view_research_interaction_logs v
        WHERE {' AND '.join(where)}
        ORDER BY v.event_timestamp ASC, v.event_id ASC;
    """

    async with pool.acquire() as conn:
        records = await conn.fetch(sql, *params)

    rows = [
        ResearchInteractionLogRow(
            event_id=r["event_id"],
            tenant_id=r["tenant_id"],
            student_id_pseudo=r["student_id_pseudo"],
            section_id=r["section_id"],
            study_condition=StudyConditionEnum(r["study_condition"]),
            course_id=r["course_id"],
            activity_id=r["activity_id"],
            activity_type=ActivityType(r["activity_type"]),
            attempt_id=r["attempt_id"],
            attempt_origin=LearningOriginEnum(r["attempt_origin"]),
            recommendation_id=r["recommendation_id"],
            knowledge_component_id=r["knowledge_component_id"],
            question_id=r["question_id"],
            question_difficulty_prior=r["question_difficulty_prior"],
            is_correct=bool(r["is_correct"]),
            response_time_seconds=float(r["response_time_seconds"]),
            response_time_ms=r["response_time_ms"],
            attempt_number=int(r["attempt_number"]),
            question_sequence=int(r["question_sequence"]),
            attempt_status=AttemptStatus(r["attempt_status"]),
            criterion_met=r["criterion_met"],
            event_timestamp=r["event_timestamp"],
            model_version=r["model_version"],
            predicted_recall_probability=r["predicted_recall_probability"],
            predicted_forgetting_risk=r["predicted_forgetting_risk"],
        )
        for r in records
    ]

    if export_format == "csv":
        fieldnames = list(ResearchInteractionLogRow.model_fields.keys())
        return _build_csv_response(
            [row.model_dump(mode="json") for row in rows],
            fieldnames=fieldnames,
            filename="research_interaction_logs.csv",
        )

    return ResearchInteractionLogsExportResponse(
        generated_at=datetime.now(UTC),
        row_count=len(rows),
        pii_stripped=True,
        rows=rows,
    )


@router.get(
    "/retention-summary",
    response_model=ResearchRetentionSummaryExportResponse,
    responses={200: {"content": {"text/csv": {}}}},
    summary="Exportar resumen O0/O1/O2 y reaprendizaje (HE2/HE3, sin PII)",
)
async def export_retention_summary(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("researcher", "teacher", "admin", "super_admin"))
    ],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    export_format: Annotated[Literal["json", "csv"], Query(alias="format")] = "json",
    course_id: Annotated[UUID | None, Query()] = None,
    section_id: Annotated[UUID | None, Query()] = None,
    study_condition: Annotated[StudyConditionEnum | None, Query()] = None,
) -> Any:
    """Aggregate per-student diagnostic (O0), immediate (O1), delayed (O2), and relearning (HE3) metrics."""
    tenant_uuid = UUID(current_user.tenant_id)
    user_uuid = UUID(current_user.user_id)

    where = ["e.tenant_id = $1"]
    params: list[Any] = [tenant_uuid]

    if current_user.role == "teacher":
        params.append(user_uuid)
        where.append(f"s.teacher_id = ${len(params)}")
    if course_id is not None:
        params.append(course_id)
        where.append(f"s.course_id = ${len(params)}")
    if section_id is not None:
        params.append(section_id)
        where.append(f"s.id = ${len(params)}")
    if study_condition is not None:
        params.append(study_condition.value)
        where.append(f"s.study_condition = ${len(params)}::study_condition_enum")

    sql = f"""
        WITH scoped_enrollments AS (
            SELECT
                e.id AS enrollment_id,
                e.student_id_pseudo,
                s.id AS section_id,
                s.study_condition::text AS study_condition,
                s.course_id
            FROM enrollments e
            JOIN sections s ON s.id = e.section_id
            WHERE {' AND '.join(where)}
        ),
        latest_by_type AS (
            SELECT DISTINCT ON (qa.enrollment_id, a.activity_type)
                qa.enrollment_id,
                a.activity_type::text AS activity_type,
                qa.score::float AS score,
                qa.completed_at
            FROM quiz_attempts qa
            JOIN activities a ON a.id = qa.activity_id
            JOIN scoped_enrollments se ON se.enrollment_id = qa.enrollment_id
            WHERE qa.status = 'completed'
              AND a.activity_type IN ('diagnostic', 'immediate_assessment', 'delayed_assessment')
            ORDER BY qa.enrollment_id, a.activity_type, qa.completed_at DESC NULLS LAST, qa.id DESC
        ),
        relearning_attempts AS (
            SELECT
                qa.enrollment_id,
                qa.attempt_number,
                COALESCE(qa.criterion_met, false) AS criterion_met,
                COALESCE(
                    qa.cumulative_relearning_seconds,
                    GREATEST(0, EXTRACT(EPOCH FROM (qa.completed_at - qa.started_at)))::int
                ) AS cumulative_seconds,
                GREATEST(0, EXTRACT(EPOCH FROM (qa.completed_at - qa.started_at)))::int AS duration_seconds,
                qa.completed_at
            FROM quiz_attempts qa
            JOIN activities a ON a.id = qa.activity_id
            JOIN scoped_enrollments se ON se.enrollment_id = qa.enrollment_id
            WHERE qa.status = 'completed'
              AND a.activity_type = 'relearning'
        ),
        relearning_agg AS (
            SELECT
                enrollment_id,
                BOOL_OR(criterion_met) AS criterion_met,
                COALESCE(
                    MIN(attempt_number) FILTER (WHERE criterion_met = true),
                    COUNT(*)::int
                ) AS attempts_to_criterion,
                COALESCE(
                    (ARRAY_AGG(cumulative_seconds ORDER BY completed_at ASC) FILTER (WHERE criterion_met = true))[1],
                    SUM(duration_seconds)::int
                ) AS seconds_to_criterion
            FROM relearning_attempts
            GROUP BY enrollment_id
        )
        SELECT
            se.student_id_pseudo,
            se.section_id,
            se.study_condition,
            se.course_id,
            o0.score AS diagnostic_score_o0,
            o1.score AS immediate_score_o1,
            o2.score AS delayed_score_o2,
            o1.completed_at AS o1_completed_at,
            o2.completed_at AS o2_completed_at,
            ra.criterion_met AS relearning_criterion_met,
            ra.attempts_to_criterion AS relearning_attempts_to_criterion,
            ra.seconds_to_criterion AS relearning_seconds_to_criterion
        FROM scoped_enrollments se
        LEFT JOIN latest_by_type o0 ON o0.enrollment_id = se.enrollment_id AND o0.activity_type = 'diagnostic'
        LEFT JOIN latest_by_type o1 ON o1.enrollment_id = se.enrollment_id AND o1.activity_type = 'immediate_assessment'
        LEFT JOIN latest_by_type o2 ON o2.enrollment_id = se.enrollment_id AND o2.activity_type = 'delayed_assessment'
        LEFT JOIN relearning_agg ra ON ra.enrollment_id = se.enrollment_id
        ORDER BY se.study_condition ASC, se.section_id ASC, se.student_id_pseudo ASC;
    """

    async with pool.acquire() as conn:
        records = await conn.fetch(sql, *params)

    rows: list[ResearchRetentionSummaryRow] = []
    for r in records:
        o0 = float(r["diagnostic_score_o0"]) if r["diagnostic_score_o0"] is not None else None
        o1 = float(r["immediate_score_o1"]) if r["immediate_score_o1"] is not None else None
        o2 = float(r["delayed_score_o2"]) if r["delayed_score_o2"] is not None else None
        o1_ts = r["o1_completed_at"]
        o2_ts = r["o2_completed_at"]

        abs_loss: float | None = None
        rel_loss: float | None = None
        interval_hours: float | None = None

        if o1 is not None and o2 is not None:
            abs_loss = round(o1 - o2, 2)
            if o1 > 0.0:
                rel_loss = round(((o1 - o2) / o1) * 100.0, 2)
        if o1_ts is not None and o2_ts is not None:
            interval_hours = round((o2_ts - o1_ts).total_seconds() / 3600.0, 2)

        rows.append(
            ResearchRetentionSummaryRow(
                student_id_pseudo=r["student_id_pseudo"],
                section_id=r["section_id"],
                study_condition=StudyConditionEnum(r["study_condition"]),
                course_id=r["course_id"],
                diagnostic_score_o0=o0,
                immediate_score_o1=o1,
                delayed_score_o2=o2,
                absolute_retention_loss=abs_loss,
                relative_retention_loss=rel_loss,
                o1_completed_at=o1_ts,
                o2_completed_at=o2_ts,
                retention_interval_hours=interval_hours,
                relearning_criterion_met=r["relearning_criterion_met"],
                relearning_attempts_to_criterion=(
                    int(r["relearning_attempts_to_criterion"])
                    if r["relearning_attempts_to_criterion"] is not None
                    else None
                ),
                relearning_seconds_to_criterion=(
                    int(r["relearning_seconds_to_criterion"])
                    if r["relearning_seconds_to_criterion"] is not None
                    else None
                ),
            )
        )

    if export_format == "csv":
        fieldnames = list(ResearchRetentionSummaryRow.model_fields.keys())
        return _build_csv_response(
            [row.model_dump(mode="json") for row in rows],
            fieldnames=fieldnames,
            filename="research_retention_summary.csv",
        )

    return ResearchRetentionSummaryExportResponse(
        generated_at=datetime.now(UTC),
        row_count=len(rows),
        pii_stripped=True,
        rows=rows,
    )


@router.get(
    "/recommendations-audit",
    response_model=ResearchRecommendationsAuditExportResponse,
    responses={200: {"content": {"text/csv": {}}}},
    summary="Exportar auditoría de recomendaciones adaptativas (sin PII)",
)
async def export_recommendations_audit(
    current_user: Annotated[
        AuthenticatedUser, Depends(require_role("researcher", "teacher", "admin", "super_admin"))
    ],
    pool: Annotated[asyncpg.Pool, Depends(get_db_pool)],
    export_format: Annotated[Literal["json", "csv"], Query(alias="format")] = "json",
    course_id: Annotated[UUID | None, Query()] = None,
    section_id: Annotated[UUID | None, Query()] = None,
    study_condition: Annotated[StudyConditionEnum | None, Query()] = None,
) -> Any:
    """Export pseudonymized recommendation audit records with p_now, p_168h, and threshold_used."""
    tenant_uuid = UUID(current_user.tenant_id)
    user_uuid = UUID(current_user.user_id)

    where = ["r.tenant_id = $1"]
    params: list[Any] = [tenant_uuid]

    if current_user.role == "teacher":
        params.append(user_uuid)
        where.append(f"s.teacher_id = ${len(params)}")
    if course_id is not None:
        params.append(course_id)
        where.append(f"s.course_id = ${len(params)}")
    if section_id is not None:
        params.append(section_id)
        where.append(f"s.id = ${len(params)}")
    if study_condition is not None:
        params.append(study_condition.value)
        where.append(f"s.study_condition = ${len(params)}::study_condition_enum")

    sql = f"""
        SELECT
            r.id AS recommendation_id,
            e.student_id_pseudo,
            s.id AS section_id,
            s.study_condition::text AS study_condition,
            r.knowledge_component_id,
            r.selection_method::text AS selection_method,
            r.p_now::float AS p_now,
            r.p_168h::float AS p_168h,
            r.threshold_used::float AS threshold_used,
            r.status::text AS status,
            r.policy_version,
            mv.version AS model_version,
            r.created_at,
            r.started_at,
            r.completed_at,
            r.requires_quiz
        FROM recommendations r
        JOIN knowledge_components kc ON kc.id = r.knowledge_component_id
        JOIN units u ON u.id = kc.unit_id
        JOIN sections s ON s.course_id = u.course_id AND s.tenant_id = r.tenant_id
        JOIN enrollments e ON e.section_id = s.id AND e.student_id = r.student_id
        LEFT JOIN predictions p ON p.id = r.prediction_id
        LEFT JOIN model_versions mv ON mv.id = p.model_version_id
        WHERE {' AND '.join(where)}
        ORDER BY r.created_at ASC, r.id ASC;
    """

    async with pool.acquire() as conn:
        records = await conn.fetch(sql, *params)

    rows = [
        ResearchRecommendationAuditRow(
            recommendation_id=r["recommendation_id"],
            student_id_pseudo=r["student_id_pseudo"],
            section_id=r["section_id"],
            study_condition=StudyConditionEnum(r["study_condition"]),
            knowledge_component_id=r["knowledge_component_id"],
            selection_method=RecommendationMethodEnum(r["selection_method"]),
            p_now=r["p_now"],
            p_168h=r["p_168h"],
            threshold_used=r["threshold_used"],
            status=RecommendationStatusEnum(r["status"]),
            policy_version=r["policy_version"],
            model_version=r["model_version"],
            created_at=r["created_at"],
            started_at=r["started_at"],
            completed_at=r["completed_at"],
            requires_quiz=bool(r["requires_quiz"]),
        )
        for r in records
    ]

    if export_format == "csv":
        fieldnames = list(ResearchRecommendationAuditRow.model_fields.keys())
        return _build_csv_response(
            [row.model_dump(mode="json") for row in rows],
            fieldnames=fieldnames,
            filename="research_recommendations_audit.csv",
        )

    return ResearchRecommendationsAuditExportResponse(
        generated_at=datetime.now(UTC),
        row_count=len(rows),
        pii_stripped=True,
        rows=rows,
    )
