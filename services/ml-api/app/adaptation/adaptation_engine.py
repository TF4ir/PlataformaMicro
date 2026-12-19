"""Pedagogical adaptation engine for spaced review recommendations.

Addresses Section 5 of TASK M5.3:
Translates retention predictions into actionable microlearning reviews while enforcing:
1. Configurable retention threshold tau (default 0.650).
2. Projected review timing with preventive safety margin (0.85 * Delta_crit).
3. Published microcontent catalog selection for authorized tenant and KC.
4. Strict 24-hour anti-fatigue frequency capping and deduplication of pending recommendations.
5. Deterministic rule-based fallback for cold-start and insufficient history states.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import asyncpg

from app.adaptation.study_guard import fetch_student_study_guard
from app.core.config import settings
from app.prediction.model_registry import RetentionModelRegistry
from app.schemas.adaptation import (
    AdaptationEvaluationResponse,
    EvaluationResultItem,
    MicrocontentSummary,
    ReasonCodeEnum,
    RecommendationItemResponse,
    RecommendationMethodEnum,
    RecommendationStatusEnum,
    RetentionBandEnum,
)
from app.schemas.prediction import KCRetentionPrediction, ModelAvailabilityStatus

logger = logging.getLogger(__name__)


async def resolve_canonical_quiz_activity(
    conn: asyncpg.Connection,
    student_id: uuid.UUID,
    tenant_id: uuid.UUID,
    kc_id: uuid.UUID,
    recommendation_id: uuid.UUID | None = None,
) -> tuple[bool, uuid.UUID | None]:
    """Resolve requires_quiz and linked_activity_id according to V02/R3 hierarchy."""
    # Priority 1: review_assignments linked to recommendation_id
    if recommendation_id is not None:
        row = await conn.fetchrow(
            """
            SELECT ra.activity_id
            FROM review_assignments ra
            JOIN activities a ON a.id = ra.activity_id
            JOIN activity_sections acts ON acts.activity_id = a.id
            JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $2
            WHERE ra.recommendation_id = $1
              AND ra.student_id = $2
              AND a.status = 'published'
              AND a.is_active = true
            LIMIT 1;
            """,
            recommendation_id,
            student_id,
        )
        if row and row["activity_id"] is not None:
            return True, row["activity_id"]

    # Priority 2: Published practice/remediation/retention_check activity assigned to student's section with questions of this KC
    act_row = await conn.fetchrow(
        """
        SELECT a.id
        FROM activities a
        JOIN activity_sections acts ON acts.activity_id = a.id
        JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $1
        JOIN activity_questions aq ON aq.activity_id = a.id
        JOIN questions q ON q.id = aq.question_id
        WHERE q.knowledge_component_id = $2
          AND a.tenant_id = $3
          AND a.status = 'published'
          AND a.is_active = true
          AND a.activity_type IN ('practice', 'remediation', 'retention_check')
        ORDER BY a.published_at DESC NULLS LAST, a.created_at DESC
        LIMIT 1;
        """,
        student_id,
        kc_id,
        tenant_id,
    )
    if act_row:
        return True, act_row["id"]

    # Priority 3: Fallback without required quiz
    return False, None


def map_reason_code(
    selection_method: str,
    availability_status: str | None = None,
    current_p: float | None = None,
    tau: float = 0.65,
    decay_days: float | None = None,
    is_teacher_assigned: bool = False,
) -> str:
    """Map decision rationale to student-facing reason code."""
    if is_teacher_assigned or selection_method == "teacher_assigned":
        return ReasonCodeEnum.TEACHER_ASSIGNED.value
    if availability_status == "cold_start":
        return ReasonCodeEnum.COLD_START_INITIAL.value
    if availability_status == "insufficient_empirical_data" or selection_method == "rule_based_fallback":
        return ReasonCodeEnum.SCHEDULED_CANONICAL.value
    if current_p is not None and current_p <= tau:
        return ReasonCodeEnum.BELOW_CONSOLIDATION_THRESHOLD.value
    if decay_days is not None and decay_days <= 3.0:
        return ReasonCodeEnum.PROJECTED_DECAY_WINDOW.value
    return ReasonCodeEnum.SCHEDULED_CANONICAL.value


def map_retention_band(p_recall: float | None, total_interactions: int) -> str:
    """Map empirical interactions and retention estimate to empathetic band."""
    if total_interactions < 3 or p_recall is None:
        return RetentionBandEnum.EXPLORING.value
    if p_recall >= 0.85:
        return RetentionBandEnum.CONSOLIDATED.value
    if p_recall >= 0.70:
        return RetentionBandEnum.IDEAL_REVIEW.value
    return RetentionBandEnum.SUGGESTED_REINFORCEMENT.value


class AdaptationEngine:
    """Orchestrates pedagogical adaptation and spaced review scheduling."""

    def __init__(
        self,
        policy_name: str = "preventive_spaced_repetition",
        policy_version: str = "1.0.0",
        anti_fatigue_hours: int | None = None,
    ) -> None:
        self.policy_name = policy_name
        self.policy_version = policy_version
        self.anti_fatigue_hours = (
            anti_fatigue_hours
            if anti_fatigue_hours is not None
            else settings.ADAPTATION_COOLDOWN_HOURS
        )

    async def evaluate_and_generate_recommendations(
        self,
        pool: asyncpg.Pool,
        student_id: uuid.UUID,
        tenant_id: uuid.UUID,
        retention_predictions: list[KCRetentionPrediction],
        tau: float | None = None,
    ) -> AdaptationEvaluationResponse:
        """Evaluate retention states and issue non-duplicate, cooldown-compliant recommendations."""
        effective_tau = tau if tau is not None else settings.DEFAULT_TAU_THRESHOLD
        now = datetime.now(UTC)
        cooldown_window = now - timedelta(hours=self.anti_fatigue_hours)

        decisions: list[EvaluationResultItem] = []
        created_count = 0

        async with pool.acquire() as conn, conn.transaction():
            # Acquire transaction-level advisory lock to serialize adaptation evaluation per student
            await conn.execute(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                f"adaptation_{student_id}",
            )

            # Enforce quasi-experimental isolation: GC, pre-pilot, or quarantine never generate recs
            guard = await fetch_student_study_guard(conn, tenant_id, student_id, now=now)
            if not guard.adaptation_allowed:
                return AdaptationEvaluationResponse(
                    student_id=student_id,
                    evaluated_at=now,
                    decisions=[],
                    recommendations_created=0,
                )

            for pred in retention_predictions:
                kc_id = pred.knowledge_component_id
                kc_name = pred.knowledge_component_name

                # --- STEP 1: Determine Pedagogical Review Need ---
                needs_review = False
                decision_reason = ""
                selection_method = RecommendationMethodEnum.PREDICTIVE_MODEL

                if pred.availability_status == ModelAvailabilityStatus.COLD_START:
                    # Cold-start fallback rule: if practiced/exposed but cold-start, recommend initial consolidation
                    if pred.total_exposures > 0 or pred.total_retrieval_attempts > 0:
                        needs_review = True
                        selection_method = RecommendationMethodEnum.RULE_BASED_FALLBACK
                        decision_reason = "Consolidación inicial sugerida por regla pedagógica de respaldo (cold-start)."
                    else:
                        decisions.append(
                            EvaluationResultItem(
                                knowledge_component_id=kc_id,
                                knowledge_component_name=kc_name,
                                decision="retention_sufficient",
                                reason="Concepto sin actividad previa de estudio.",
                            )
                        )
                        continue

                elif pred.availability_status in (
                    ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA,
                    ModelAvailabilityStatus.MODEL_UNAVAILABLE,
                ):
                    # Missing/uncalibrated artifact in production: deterministic fallback
                    needs_review = True
                    selection_method = RecommendationMethodEnum.RULE_BASED_FALLBACK
                    decision_reason = "Repaso preventivo programado según calendario canónico de refuerzo."

                else:
                    # Active predictive model available (EMPIRICAL_MODEL_READY or SYNTHETIC_TEST_MODE)
                    if pred.current_recall_probability <= effective_tau:
                        needs_review = True
                        decision_reason = f"Probabilidad actual ({pred.current_recall_probability:.2f}) se encuentra en o por debajo del umbral de consolidación ({effective_tau:.2f})."
                    elif pred.predicted_forgetting_time_days is not None and pred.predicted_forgetting_time_days <= 3.0:
                        needs_review = True
                        decision_reason = f"Se proyecta que la probabilidad descenderá al umbral en {pred.predicted_forgetting_time_days:.1f} días. Momento ideal para repaso preventivo."
                    else:
                        decisions.append(
                            EvaluationResultItem(
                                knowledge_component_id=kc_id,
                                knowledge_component_name=kc_name,
                                decision="retention_sufficient",
                                selection_method=selection_method,
                                model_version=pred.canonical_model_version or pred.model_version,
                                predicted_forgetting_time_seconds=pred.predicted_forgetting_time_seconds,
                                reason=f"Retención estimada ({pred.current_recall_probability:.2f}) confortable por encima del umbral.",
                            )
                        )
                        continue

                if not needs_review:
                    continue

                # --- STEP 2: Anti-Fatigue 24h & Active Duplication Check ---
                existing_rec = await conn.fetchrow(
                    """
                    SELECT id, status, created_at, cooldown_until
                    FROM recommendations
                    WHERE student_id = $1 AND knowledge_component_id = $2
                      AND (
                          status IN ('pending', 'delivered', 'in_progress')
                          OR created_at >= $3
                          OR (cooldown_until IS NOT NULL AND cooldown_until > $4)
                      )
                    ORDER BY created_at DESC
                    LIMIT 1;
                    """,
                    student_id,
                    kc_id,
                    cooldown_window,
                    now,
                )

                if existing_rec:
                    if existing_rec["status"] in ("pending", "delivered", "in_progress"):
                        decisions.append(
                            EvaluationResultItem(
                                knowledge_component_id=kc_id,
                                knowledge_component_name=kc_name,
                                decision="cooldown_active",
                                recommendation_id=existing_rec["id"],
                                reason="Existe una recomendación previa pendiente o activa para este concepto.",
                            )
                        )
                    else:
                        decisions.append(
                            EvaluationResultItem(
                                knowledge_component_id=kc_id,
                                knowledge_component_name=kc_name,
                                decision="cooldown_active",
                                recommendation_id=existing_rec["id"],
                                reason=f"Límite anti-fatiga activo: se emitió una recomendación hace menos de {self.anti_fatigue_hours} horas.",
                            )
                        )
                    continue

                # --- STEP 3: Catalog Microcontent Selection ---
                microcontent = await conn.fetchrow(
                    """
                    SELECT id, title, content_type, estimated_duration_seconds
                    FROM microcontents
                    WHERE knowledge_component_id = $1 
                      AND tenant_id = $2 
                      AND is_published = true
                    ORDER BY created_at ASC
                    LIMIT 1;
                    """,
                    kc_id,
                    tenant_id,
                )

                if not microcontent:
                    decisions.append(
                        EvaluationResultItem(
                            knowledge_component_id=kc_id,
                            knowledge_component_name=kc_name,
                            decision="no_content_available",
                            reason="No existe microcontenido publicado en catálogo para este componente.",
                        )
                    )
                    continue

                # --- STEP 4: Schedule and Persist Recommendation with Activity Snapshot ---
                rec_id = uuid.uuid4()
                idempotency_key = uuid.uuid4()
                scheduled_for = pred.recommended_review_time or now
                cooldown_until = now + timedelta(hours=self.anti_fatigue_hours)
                expires_at = now + timedelta(days=7)

                requires_quiz, linked_act_id = await resolve_canonical_quiz_activity(
                    conn=conn,
                    student_id=student_id,
                    tenant_id=tenant_id,
                    kc_id=kc_id,
                )

                resolved_prediction_id: uuid.UUID | None = None
                if pred.prediction_id is not None:
                    resolved_prediction_id = await conn.fetchval(
                        "SELECT id FROM predictions WHERE id = $1 LIMIT 1;",
                        pred.prediction_id,
                    )
                if resolved_prediction_id is None:
                    resolved_prediction_id = await conn.fetchval(
                        """
                        SELECT id
                        FROM predictions
                        WHERE student_id = $1 AND knowledge_component_id = $2 AND tenant_id = $3
                        ORDER BY created_at DESC
                        LIMIT 1;
                        """,
                        student_id,
                        kc_id,
                        tenant_id,
                    )

                p_now_val = round(max(0.0, min(1.0, float(pred.current_recall_probability))), 4)
                p_168h_val: float | None = None
                for h_item in pred.horizons:
                    if h_item.horizon_hours == 168:
                        p_168h_val = round(max(0.0, min(1.0, float(h_item.predicted_recall_probability))), 4)
                        break
                threshold_used_val = round(max(0.0, min(1.0, float(effective_tau))), 3)

                await conn.execute(
                    """
                    INSERT INTO recommendations (
                        id, tenant_id, prediction_id, student_id, knowledge_component_id,
                        microcontent_id, selection_method, decision_reason,
                        status, policy_name, policy_version, scheduled_for,
                        cooldown_until, expires_at, idempotency_key, requires_quiz,
                        linked_activity_id, p_now, p_168h, threshold_used, created_at
                    ) VALUES (
                        $1, $2, $3, $4, $5,
                        $6, $7::recommendation_method_enum, $8,
                        'pending'::recommendation_status_enum, $9, $10, $11,
                        $12, $13, $14, $15, $16, $17, $18, $19, $20
                    )
                    """,
                    rec_id,
                    tenant_id,
                    resolved_prediction_id,
                    student_id,
                    kc_id,
                    microcontent["id"],
                    selection_method.value,
                    decision_reason,
                    self.policy_name,
                    self.policy_version,
                    scheduled_for,
                    cooldown_until,
                    expires_at,
                    idempotency_key,
                    requires_quiz,
                    linked_act_id,
                    p_now_val,
                    p_168h_val,
                    threshold_used_val,
                    now,
                )

                created_count += 1
                model_ver_label = (
                    pred.canonical_model_version or pred.model_version
                    if selection_method == RecommendationMethodEnum.PREDICTIVE_MODEL
                    else None
                )
                decisions.append(
                    EvaluationResultItem(
                        knowledge_component_id=kc_id,
                        knowledge_component_name=kc_name,
                        decision="recommended",
                        recommendation_id=rec_id,
                        selection_method=selection_method,
                        model_version=model_ver_label,
                        predicted_forgetting_time_seconds=pred.predicted_forgetting_time_seconds,
                        reason=decision_reason,
                    )
                )

        return AdaptationEvaluationResponse(
            student_id=student_id,
            evaluated_at=now,
            decisions=decisions,
            recommendations_created=created_count,
        )

    async def get_active_recommendations(
        self,
        pool: asyncpg.Pool,
        student_id: uuid.UUID,
        tenant_id: uuid.UUID,
        include_completed: bool = False,
        include_expired: bool = False,
    ) -> list[RecommendationItemResponse]:
        """Fetch recommendations for the student, resolving KC, course, and snapshot details."""
        async with pool.acquire() as conn:
            guard = await fetch_student_study_guard(conn, tenant_id, student_id)
            if not guard.adaptation_allowed:
                return []

            query = """
                SELECT 
                    r.id,
                    r.knowledge_component_id,
                    kc.name AS kc_name,
                    c.name AS course_name,
                    r.selection_method::text AS selection_method,
                    r.decision_reason,
                    r.status::text AS status,
                    r.created_at,
                    r.started_at,
                    r.scheduled_for,
                    r.cooldown_until,
                    r.expires_at,
                    r.completed_at,
                    r.requires_quiz,
                    r.linked_activity_id,
                    r.policy_version,
                    r.p_now::float AS p_now,
                    r.p_168h::float AS p_168h,
                    r.threshold_used::float AS threshold_used,
                    mv.version AS model_version,
                    p.predicted_recall_probability::float AS current_p,
                    p.predicted_forgetting_time_seconds::float AS predicted_forgetting_time_seconds,
                    (p.predicted_forgetting_time_seconds / 86400.0)::float AS decay_days,
                    p.prediction_status::text AS avail_status,
                    COALESCE(sks.total_interactions, 0) AS total_interactions,
                    m.id AS microcontent_id,
                    m.title AS microcontent_title,
                    m.content_type::text AS content_type,
                    m.estimated_duration_seconds
                FROM recommendations r
                JOIN knowledge_components kc ON r.knowledge_component_id = kc.id
                LEFT JOIN units u ON kc.unit_id = u.id
                LEFT JOIN courses c ON u.course_id = c.id
                JOIN microcontents m ON r.microcontent_id = m.id
                LEFT JOIN predictions p ON p.id = r.prediction_id
                LEFT JOIN model_versions mv ON mv.id = p.model_version_id
                LEFT JOIN student_knowledge_states sks ON sks.student_id = r.student_id AND sks.knowledge_component_id = r.knowledge_component_id
                WHERE r.student_id = $1 AND r.tenant_id = $2
            """
            if not include_completed:
                query += " AND r.status IN ('pending', 'delivered', 'in_progress')"
            if not include_expired:
                query += " AND (r.status != 'expired' AND (r.expires_at IS NULL OR r.expires_at > now()))"
            query += " ORDER BY CASE WHEN r.status = 'in_progress' THEN 0 WHEN r.status IN ('pending', 'delivered') THEN 1 ELSE 2 END, r.created_at DESC"

            rows = await conn.fetch(query, student_id, tenant_id)

            results: list[RecommendationItemResponse] = []
            for idx, r in enumerate(rows):
                r_status = r["status"]
                req_quiz = bool(r["requires_quiz"])
                linked_act = r["linked_activity_id"]

                # Preview snapshot for pending/delivered if unset
                if not req_quiz and linked_act is None and r_status in ("pending", "delivered"):
                    req_quiz, linked_act = await resolve_canonical_quiz_activity(
                        conn=conn,
                        student_id=student_id,
                        tenant_id=tenant_id,
                        kc_id=r["knowledge_component_id"],
                        recommendation_id=r["id"],
                    )

                reason_code = map_reason_code(
                    selection_method=r["selection_method"],
                    availability_status=r["avail_status"],
                    current_p=r["current_p"],
                    tau=settings.DEFAULT_TAU_THRESHOLD,
                    decay_days=r["decay_days"],
                )
                retention_band = map_retention_band(
                    p_recall=r["current_p"],
                    total_interactions=r["total_interactions"],
                )
                resolved_mv = r["model_version"]
                if resolved_mv is None and r["selection_method"] == "predictive_model":
                    _m, _meta, _st = RetentionModelRegistry().get_active_model()
                    if _meta is not None:
                        arch = (_meta.architecture or "").strip().lower()
                        resolved_mv = (
                            f"calibrated-das3h-{_meta.model_version}"
                            if arch == "calibrated_das3h"
                            else _meta.model_version
                        )

                results.append(
                    RecommendationItemResponse(
                        id=r["id"],
                        knowledge_component_id=r["knowledge_component_id"],
                        knowledge_component_name=r["kc_name"],
                        course_name=r["course_name"],
                        microcontent=MicrocontentSummary(
                            id=r["microcontent_id"],
                            title=r["microcontent_title"],
                            content_type=r["content_type"],
                            estimated_duration_seconds=r["estimated_duration_seconds"],
                        ),
                        selection_method=RecommendationMethodEnum(r["selection_method"]),
                        decision_reason=r["decision_reason"] or "",
                        status=RecommendationStatusEnum(r_status),
                        priority_rank=idx + 1,
                        reason_code=reason_code,
                        retention_band=retention_band,
                        requires_quiz=req_quiz,
                        linked_activity_id=linked_act,
                        policy_version=r["policy_version"] or self.policy_version,
                        model_version=resolved_mv,
                        predicted_forgetting_time_seconds=r["predicted_forgetting_time_seconds"],
                        p_now=r["p_now"],
                        p_168h=r["p_168h"],
                        threshold_used=r["threshold_used"],
                        created_at=r["created_at"],
                        started_at=r["started_at"],
                        scheduled_for=r["scheduled_for"],
                        cooldown_until=r["cooldown_until"],
                        expires_at=r["expires_at"],
                        completed_at=r["completed_at"],
                        is_pending=r_status in ("pending", "delivered"),
                    )
                )

            return results

    async def _expire_with_v10(
        self,
        conn: asyncpg.Connection,
        recommendation_id: uuid.UUID,
        now: datetime,
    ) -> None:
        """Force recommendation to expired and any active quiz attempt to abandoned (Rule V10)."""
        await conn.execute(
            """
            UPDATE quiz_attempts
            SET status = 'abandoned'::attempt_status_enum,
                completed_at = $1
            WHERE recommendation_id = $2 AND status = 'in_progress';
            """,
            now,
            recommendation_id,
        )
        await conn.execute(
            """
            UPDATE recommendations
            SET status = 'expired'::recommendation_status_enum
            WHERE id = $1;
            """,
            recommendation_id,
        )

    async def start_recommendation(
        self,
        pool: asyncpg.Pool,
        recommendation_id: uuid.UUID,
        student_id: uuid.UUID,
        tenant_id: uuid.UUID,
    ) -> dict[str, Any]:
        """Atomically validate prerequisites and transition recommendation to in_progress."""
        now = datetime.now(UTC)
        async with pool.acquire() as conn:
            tx = conn.transaction()
            await tx.start()
            try:
                rec = await conn.fetchrow(
                    """
                    SELECT r.id, r.student_id, r.tenant_id, r.microcontent_id,
                           r.knowledge_component_id, r.status::text AS status,
                           r.started_at, r.expires_at, r.requires_quiz, r.linked_activity_id,
                           m.is_published AS microcontent_published
                    FROM recommendations r
                    LEFT JOIN microcontents m ON m.id = r.microcontent_id
                    WHERE r.id = $1 AND r.student_id = $2 AND r.tenant_id = $3
                    FOR UPDATE OF r;
                    """,
                    recommendation_id,
                    student_id,
                    tenant_id,
                )
                if not rec:
                    await tx.rollback()
                    raise KeyError(f"Recomendación {recommendation_id} no encontrada.")

                curr_status = rec["status"]
                if curr_status in ("completed", "dismissed"):
                    await tx.rollback()
                    raise ValueError("TERMINAL_STATUS")

                if curr_status == "expired":
                    await tx.rollback()
                    raise ValueError("EXPIRED")

                # Check expiration date (applies to both pending and in_progress)
                if rec["expires_at"] and now > rec["expires_at"]:
                    await self._expire_with_v10(conn, recommendation_id, now)
                    await tx.commit()
                    raise ValueError("EXPIRED")

                # Check microcontent published
                if not rec["microcontent_published"]:
                    await self._expire_with_v10(conn, recommendation_id, now)
                    await tx.commit()
                    raise ValueError("CONTENT_UNAVAILABLE")

                if curr_status == "in_progress":
                    await tx.commit()
                    return {
                        "recommendation_id": rec["id"],
                        "status": RecommendationStatusEnum.IN_PROGRESS,
                        "started_at": rec["started_at"] or now,
                        "microcontent_id": rec["microcontent_id"],
                        "requires_quiz": bool(rec["requires_quiz"]),
                        "linked_activity_id": rec["linked_activity_id"],
                        "already_started": True,
                    }

                # Resolve canonical quiz activity if not already snapshot-persisted
                req_quiz = bool(rec["requires_quiz"])
                act_id = rec["linked_activity_id"]
                if not req_quiz and act_id is None:
                    req_quiz, act_id = await resolve_canonical_quiz_activity(
                        conn=conn,
                        student_id=student_id,
                        tenant_id=tenant_id,
                        kc_id=rec["knowledge_component_id"],
                        recommendation_id=recommendation_id,
                    )

                # If requires_quiz is true, check linked activity availability
                if req_quiz and act_id is not None:
                    act_avail = await conn.fetchval(
                        """
                        SELECT a.id
                        FROM activities a
                        JOIN activity_sections acts ON acts.activity_id = a.id
                        JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $2
                        WHERE a.id = $1 AND a.status = 'published' AND a.is_active = true
                        LIMIT 1;
                        """,
                        act_id,
                        student_id,
                    )
                    if not act_avail:
                        await self._expire_with_v10(conn, recommendation_id, now)
                        await tx.commit()
                        raise ValueError("CONTENT_UNAVAILABLE")

                started_at = rec["started_at"] or now
                await conn.execute(
                    """
                    UPDATE recommendations
                    SET status = 'in_progress'::recommendation_status_enum,
                        started_at = $1,
                        requires_quiz = $2,
                        linked_activity_id = $3
                    WHERE id = $4;
                    """,
                    started_at,
                    req_quiz,
                    act_id,
                    recommendation_id,
                )
                await tx.commit()

                return {
                    "recommendation_id": rec["id"],
                    "status": RecommendationStatusEnum.IN_PROGRESS,
                    "started_at": started_at,
                    "microcontent_id": rec["microcontent_id"],
                    "requires_quiz": req_quiz,
                    "linked_activity_id": act_id,
                    "already_started": False,
                }
            except Exception:
                try:
                    await tx.rollback()
                except Exception as rollback_err:  # noqa: BLE001
                    logger.debug("Rollback error ignored after start failure: %s", rollback_err)
                raise

    async def mark_recommendation_completed(
        self,
        pool: asyncpg.Pool,
        recommendation_id: uuid.UUID,
        student_id: uuid.UUID,
        tenant_id: uuid.UUID,
    ) -> bool:
        """Mark a recommendation as completed, verifying ownership and tenant isolation."""
        now = datetime.now(UTC)
        async with pool.acquire() as conn:
            result = await conn.execute(
                """
                UPDATE recommendations
                SET status = 'completed'::recommendation_status_enum,
                    completed_at = $1
                WHERE id = $2 AND student_id = $3 AND tenant_id = $4
                  AND status IN ('pending', 'delivered', 'in_progress')
                """,
                now,
                recommendation_id,
                student_id,
                tenant_id,
            )
            return bool(result == "UPDATE 1")
