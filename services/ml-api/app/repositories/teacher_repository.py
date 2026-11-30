"""Repository for teacher telemetry, courses, student roster, student follow-up, and reports."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Any

import asyncpg

from app.adaptation.adaptation_engine import map_reason_code, map_retention_band
from app.core.config import settings
from app.schemas.learning import (
    KCObservedMetrics,
    KCPredictiveEstimate,
    ScoreEvolutionItem,
)
from app.schemas.teacher_analytics import (
    DEFAULT_PREDICTIVE_DISCLAIMER_CODE,
    ActivityTypeBreakdownItem,
    AdaptiveCycleSummary,
    AdaptiveRecommendationsStatusSummary,
    GrowthTrajectoryItem,
    HeatmapData,
    HeatmapKCItem,
    HeatmapStudentRow,
    KCPerformanceItem,
    NoContentAvailableKCItem,
    ProficiencyDistributionItem,
    RetentionBandDistribution,
    ScoreDistributionBucket,
    SectionReportsMetric,
    TeacherAiInsight,
    TeacherCourseDetail,
    TeacherDashboardResponse,
    TeacherKCDetailItem,
    TeacherKCObservedMetrics,
    TeacherKCPredictiveSummary,
    TeacherObservedSummary,
    TeacherPredictiveSummary,
    TeacherQuestionErrorMetric,
    TeacherReportsResponse,
    TeacherSectionSummary,
    TeacherStudentActivityHistoryItem,
    TeacherStudentDetailResponse,
    TeacherStudentKCDetail,
    TeacherStudentObservedSummary,
    TeacherStudentPredictiveSnapshot,
    TeacherStudentQuickItem,
    TeacherStudentRecommendationItem,
    TeacherStudentRecord,
    TeacherUnitItem,
    TopRecommendedKCItem,
    compute_low_sample_warning,
)

logger = logging.getLogger(__name__)

_SCORE_BUCKETS: list[tuple[str, float, float, bool]] = [
    ("0-59%", 0.0, 59.99, False),
    ("60-69%", 60.0, 69.99, False),
    ("70-79%", 70.0, 79.99, False),
    ("80-89%", 80.0, 89.99, False),
    ("90-100%", 90.0, 100.0, True),
]


def _classify_student_status(
    observed_accuracy: float | None,
    has_evidence: bool,
) -> str:
    """Map observed percentage to empathetic Spanish pedagogical status label."""
    if not has_evidence or observed_accuracy is None:
        return "Sin evidencia suficiente"
    if observed_accuracy >= 80.0:
        return "Consolidado"
    if observed_accuracy >= 65.0:
        return "En proceso"
    return "Refuerzo sugerido"


def _merge_period_bounds(
    *pairs: tuple[datetime | None, datetime | None],
) -> tuple[datetime | None, datetime | None]:
    """Combine multiple (start, end) nullable timestamp pairs safely."""
    starts = [p[0] for p in pairs if p[0] is not None]
    ends = [p[1] for p in pairs if p[1] is not None]
    return (min(starts) if starts else None, max(ends) if ends else None)


class TeacherRepository:
    """Async PostgreSQL repository enforcing strict teacher-section/tenant isolation."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def _resolve_authorized_sections(
        self,
        conn: asyncpg.Connection,
        *,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        role: str,
        section_id: uuid.UUID | None = None,
        course_id: uuid.UUID | None = None,
    ) -> tuple[list[TeacherSectionSummary], list[uuid.UUID]]:
        """Resolve sections assigned to teacher (or tenant for admins) and validate explicit filters."""
        all_sql = """
            SELECT s.id, s.name, s.course_id, c.name AS course_name,
                   COUNT(e.id)::int AS students_count
            FROM sections s
            JOIN courses c ON s.course_id = c.id
            LEFT JOIN enrollments e ON s.id = e.section_id AND e.tenant_id = $1
            WHERE s.tenant_id = $1
        """
        all_params: list[Any] = [tenant_id]
        if role == "teacher":
            all_params.append(teacher_id)
            all_sql += f" AND s.teacher_id = ${len(all_params)}"
        all_sql += " GROUP BY s.id, s.name, s.course_id, c.name ORDER BY c.name, s.name"

        all_rows = await conn.fetch(all_sql, *all_params)
        all_sections = [
            TeacherSectionSummary(
                id=r["id"],
                name=r["name"],
                course_id=r["course_id"],
                course_name=r["course_name"],
                students_count=r["students_count"],
            )
            for r in all_rows
        ]
        authorized_sec_ids = {s.id for s in all_sections}
        authorized_course_ids = {s.course_id for s in all_sections}

        if section_id is not None and section_id not in authorized_sec_ids:
            raise KeyError("Sección no encontrada o no asignada al docente.")
        if course_id is not None and course_id not in authorized_course_ids:
            raise KeyError("Curso no encontrado o no asignado al docente.")

        if section_id is not None:
            if course_id is not None:
                matching = [
                    s.id
                    for s in all_sections
                    if s.id == section_id and s.course_id == course_id
                ]
                if not matching:
                    raise KeyError("La sección solicitada no corresponde al curso indicado.")
                active_sec_ids = matching
            else:
                active_sec_ids = [section_id]
        elif course_id is not None:
            active_sec_ids = [s.id for s in all_sections if s.course_id == course_id]
        else:
            active_sec_ids = [s.id for s in all_sections]

        return all_sections, active_sec_ids

    async def _fetch_observed_summary(
        self,
        conn: asyncpg.Connection,
        *,
        tenant_id: uuid.UUID,
        active_sec_ids: list[uuid.UUID],
    ) -> TeacherObservedSummary:
        """Compute strictly empirical observed metrics scoped to active sections."""
        if not active_sec_ids:
            return TeacherObservedSummary()

        attempt_row = await conn.fetchrow(
            """
            SELECT COUNT(qa.id)::int AS total_attempts,
                   COUNT(qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_attempts,
                   COUNT(DISTINCT qa.student_id)::int AS attempt_students,
                   AVG(qa.score) FILTER (WHERE qa.status = 'completed')::float AS avg_score,
                   MIN(qa.started_at) AS min_att_ts,
                   MAX(COALESCE(qa.completed_at, qa.started_at)) AS max_att_ts
            FROM quiz_attempts qa
            JOIN enrollments e ON qa.enrollment_id = e.id
            WHERE e.section_id = ANY($1::uuid[]) AND qa.tenant_id = $2;
            """,
            active_sec_ids,
            tenant_id,
        )
        ans_row = await conn.fetchrow(
            """
            SELECT COUNT(ae.id)::int AS total_answers,
                   COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_answers,
                   COUNT(DISTINCT ae.student_id)::int AS answer_students,
                   MIN(ae.event_timestamp) AS min_ans_ts,
                   MAX(ae.event_timestamp) AS max_ans_ts
            FROM answer_events ae
            JOIN quiz_attempts qa ON qa.id = ae.attempt_id
            JOIN enrollments e ON qa.enrollment_id = e.id
            WHERE e.section_id = ANY($1::uuid[]) AND ae.tenant_id = $2;
            """,
            active_sec_ids,
            tenant_id,
        )

        total_attempts = int(attempt_row["total_attempts"] or 0) if attempt_row else 0
        completed_attempts = int(attempt_row["completed_attempts"] or 0) if attempt_row else 0
        attempt_students = int(attempt_row["attempt_students"] or 0) if attempt_row else 0
        avg_score = (
            round(float(attempt_row["avg_score"]), 1)
            if attempt_row and attempt_row["avg_score"] is not None
            else None
        )

        total_answers = int(ans_row["total_answers"] or 0) if ans_row else 0
        correct_answers = int(ans_row["correct_answers"] or 0) if ans_row else 0
        answer_students = int(ans_row["answer_students"] or 0) if ans_row else 0
        avg_accuracy = (
            round((correct_answers / total_answers) * 100.0, 1)
            if total_answers > 0
            else None
        )

        period_start, period_end = _merge_period_bounds(
            (
                ans_row["min_ans_ts"] if ans_row else None,
                ans_row["max_ans_ts"] if ans_row else None,
            ),
            (
                attempt_row["min_att_ts"] if attempt_row else None,
                attempt_row["max_att_ts"] if attempt_row else None,
            ),
        )

        return TeacherObservedSummary(
            participating_students=max(answer_students, attempt_students),
            total_attempts=total_attempts,
            completed_attempts=completed_attempts,
            total_answers=total_answers,
            correct_answers=correct_answers,
            average_accuracy=avg_accuracy,
            average_score=avg_score,
            period_start=period_start,
            period_end=period_end,
        )

    async def _fetch_predictive_summary(
        self,
        conn: asyncpg.Connection,
        *,
        tenant_id: uuid.UUID,
        active_sec_ids: list[uuid.UUID],
    ) -> TeacherPredictiveSummary:
        """Aggregate read-only retention & mastery estimates separated from direct observations."""
        if not active_sec_ids:
            return TeacherPredictiveSummary()

        rows = await conn.fetch(
            """
            WITH scoped_pairs AS (
                SELECT DISTINCT e.student_id, kc.id AS kc_id
                FROM enrollments e
                JOIN sections s ON s.id = e.section_id
                JOIN units u ON u.course_id = s.course_id
                JOIN knowledge_components kc ON kc.unit_id = u.id
                WHERE s.id = ANY($1::uuid[])
                  AND e.tenant_id = $2
                  AND kc.tenant_id = $2
                  AND kc.is_active = true
            )
            SELECT
                sp.student_id,
                sp.kc_id,
                sks.p_mastery::float AS p_mastery,
                COALESCE(sks.total_interactions, 0)::int AS total_interactions,
                sks.last_updated_at,
                lp.predicted_recall_probability::float AS estimated_retention,
                lp.model_version,
                lp.created_at AS predicted_at
            FROM scoped_pairs sp
            LEFT JOIN student_knowledge_states sks
              ON sks.student_id = sp.student_id
             AND sks.knowledge_component_id = sp.kc_id
             AND sks.tenant_id = $2
            LEFT JOIN LATERAL (
                SELECT p.predicted_recall_probability, mv.version AS model_version, p.created_at
                FROM predictions p
                LEFT JOIN model_versions mv ON mv.id = p.model_version_id
                WHERE p.student_id = sp.student_id
                  AND p.knowledge_component_id = sp.kc_id
                  AND p.tenant_id = $2
                ORDER BY p.created_at DESC
                LIMIT 1
            ) lp ON true
            WHERE sks.id IS NOT NULL OR lp.predicted_recall_probability IS NOT NULL;
            """,
            active_sec_ids,
            tenant_id,
        )

        if not rows:
            return TeacherPredictiveSummary()

        students_with = {r["student_id"] for r in rows}
        kcs_with = {r["kc_id"] for r in rows}
        p_masteries = [float(r["p_mastery"]) for r in rows if r["p_mastery"] is not None]
        est_rets = [
            float(r["estimated_retention"])
            for r in rows
            if r["estimated_retention"] is not None
        ]

        dist = RetentionBandDistribution()
        latest_version: str | None = None
        latest_version_ts: datetime | None = None
        last_estimated_at: datetime | None = None

        for r in rows:
            eff_p = (
                float(r["estimated_retention"])
                if r["estimated_retention"] is not None
                else (float(r["p_mastery"]) if r["p_mastery"] is not None else None)
            )
            band = map_retention_band(eff_p, int(r["total_interactions"] or 0))
            if band == "consolidated":
                dist.consolidated += 1
            elif band == "ideal_review":
                dist.ideal_review += 1
            elif band == "suggested_reinforcement":
                dist.suggested_reinforcement += 1
            else:
                dist.exploring += 1

            row_ts = r["predicted_at"] or r["last_updated_at"]
            if row_ts is not None and (last_estimated_at is None or row_ts > last_estimated_at):
                last_estimated_at = row_ts
            if (
                r["model_version"]
                and r["predicted_at"] is not None
                and (latest_version_ts is None or r["predicted_at"] > latest_version_ts)
            ):
                latest_version_ts = r["predicted_at"]
                latest_version = r["model_version"]

        return TeacherPredictiveSummary(
            students_with_estimates=len(students_with),
            kcs_with_estimates=len(kcs_with),
            average_p_mastery=(
                round(sum(p_masteries) / len(p_masteries), 3) if p_masteries else None
            ),
            average_estimated_retention=(
                round(sum(est_rets) / len(est_rets), 3) if est_rets else None
            ),
            retention_band_distribution=dist,
            latest_model_version=latest_version,
            last_estimated_at=last_estimated_at,
            disclaimer_code=DEFAULT_PREDICTIVE_DISCLAIMER_CODE,
        )

    async def _fetch_adaptive_cycle_summary(
        self,
        conn: asyncpg.Connection,
        *,
        tenant_id: uuid.UUID,
        active_sec_ids: list[uuid.UUID],
    ) -> AdaptiveCycleSummary:
        """Compute recommendation counts by status, top KCs, and KCs without published microcontent."""
        if not active_sec_ids:
            return AdaptiveCycleSummary()

        status_row = await conn.fetchrow(
            """
            SELECT
                COUNT(*) FILTER (WHERE r.status::text = 'pending')::int AS raw_pending_cnt,
                COUNT(*) FILTER (WHERE r.status::text = 'delivered')::int AS delivered_cnt,
                COUNT(*) FILTER (WHERE r.status::text = 'in_progress')::int AS in_progress_cnt,
                COUNT(*) FILTER (WHERE r.status::text = 'completed')::int AS completed_cnt,
                COUNT(*) FILTER (WHERE r.status::text = 'expired')::int AS expired_cnt,
                COUNT(*) FILTER (WHERE r.status::text = 'dismissed')::int AS dismissed_cnt,
                COUNT(*)::int AS total_cnt
            FROM recommendations r
            WHERE r.tenant_id = $2
              AND EXISTS (
                  SELECT 1
                  FROM enrollments e
                  JOIN sections s ON s.id = e.section_id
                  JOIN units u ON u.course_id = s.course_id
                  JOIN knowledge_components kc ON kc.unit_id = u.id
                  WHERE s.id = ANY($1::uuid[])
                    AND e.tenant_id = $2
                    AND e.student_id = r.student_id
                    AND kc.id = r.knowledge_component_id
              );
            """,
            active_sec_ids,
            tenant_id,
        )

        raw_pending = int(status_row["raw_pending_cnt"] or 0) if status_row else 0
        delivered = int(status_row["delivered_cnt"] or 0) if status_row else 0
        recs_by_status = AdaptiveRecommendationsStatusSummary(
            pending=raw_pending + delivered,
            delivered=delivered,
            in_progress=int(status_row["in_progress_cnt"] or 0) if status_row else 0,
            completed=int(status_row["completed_cnt"] or 0) if status_row else 0,
            expired=int(status_row["expired_cnt"] or 0) if status_row else 0,
            dismissed=int(status_row["dismissed_cnt"] or 0) if status_row else 0,
            total=int(status_row["total_cnt"] or 0) if status_row else 0,
        )

        top_kc_rows = await conn.fetch(
            """
            SELECT
                kc.id AS kc_id,
                kc.name AS kc_name,
                MIN(c.name) AS course_name,
                COUNT(r.id)::int AS recs_cnt,
                COUNT(r.id) FILTER (WHERE r.status::text IN ('pending', 'delivered'))::int AS pending_cnt,
                COUNT(r.id) FILTER (WHERE r.status::text = 'in_progress')::int AS in_progress_cnt,
                COUNT(r.id) FILTER (WHERE r.status::text = 'completed')::int AS completed_cnt,
                COUNT(r.id) FILTER (WHERE r.status::text = 'expired')::int AS expired_cnt,
                COUNT(DISTINCT r.student_id)::int AS sample_size_students
            FROM recommendations r
            JOIN knowledge_components kc ON kc.id = r.knowledge_component_id
            JOIN units u ON u.id = kc.unit_id
            JOIN courses c ON c.id = u.course_id
            WHERE r.tenant_id = $2
              AND EXISTS (
                  SELECT 1
                  FROM enrollments e
                  JOIN sections s ON s.id = e.section_id
                  WHERE s.id = ANY($1::uuid[])
                    AND s.course_id = c.id
                    AND e.tenant_id = $2
                    AND e.student_id = r.student_id
              )
            GROUP BY kc.id, kc.name
            ORDER BY recs_cnt DESC, pending_cnt DESC, kc.name ASC
            LIMIT 10;
            """,
            active_sec_ids,
            tenant_id,
        )
        top_recommended_kcs = [
            TopRecommendedKCItem(
                knowledge_component_id=kr["kc_id"],
                knowledge_component_name=kr["kc_name"],
                course_name=kr["course_name"],
                recommendations_count=kr["recs_cnt"],
                pending_count=kr["pending_cnt"],
                in_progress_count=kr["in_progress_cnt"],
                completed_count=kr["completed_cnt"],
                expired_count=kr["expired_cnt"],
                sample_size_students=kr["sample_size_students"],
            )
            for kr in top_kc_rows
        ]

        no_content_rows = await conn.fetch(
            """
            SELECT
                kc.id AS kc_id,
                kc.name AS kc_name,
                c.id AS course_id,
                c.name AS course_name,
                u.title AS unit_title,
                COUNT(DISTINCT e.student_id)::int AS affected_students_count
            FROM sections s
            JOIN courses c ON c.id = s.course_id
            JOIN units u ON u.course_id = c.id
            JOIN knowledge_components kc ON kc.unit_id = u.id
            LEFT JOIN enrollments e ON e.section_id = s.id AND e.tenant_id = $2
            WHERE s.id = ANY($1::uuid[])
              AND s.tenant_id = $2
              AND kc.tenant_id = $2
              AND kc.is_active = true
              AND NOT EXISTS (
                  SELECT 1
                  FROM microcontents m
                  WHERE m.knowledge_component_id = kc.id
                    AND m.tenant_id = $2
                    AND m.is_published = true
              )
            GROUP BY kc.id, kc.name, c.id, c.name, u.title, u.order_index
            ORDER BY affected_students_count DESC, c.name ASC, u.order_index ASC, kc.name ASC;
            """,
            active_sec_ids,
            tenant_id,
        )
        no_content_kcs = [
            NoContentAvailableKCItem(
                knowledge_component_id=nr["kc_id"],
                knowledge_component_name=nr["kc_name"],
                course_id=nr["course_id"],
                course_name=nr["course_name"],
                unit_title=nr["unit_title"],
                affected_students_count=nr["affected_students_count"],
                published_microcontents_count=0,
            )
            for nr in no_content_rows
        ]

        return AdaptiveCycleSummary(
            recommendations_by_status=recs_by_status,
            top_recommended_kcs=top_recommended_kcs,
            no_content_available_kcs=no_content_kcs,
        )

    async def get_teacher_dashboard(
        self,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        role: str,
        section_id: uuid.UUID | None = None,
    ) -> TeacherDashboardResponse:
        """Aggregate KPI statistics, sample-size metadata, predictive summary, and adaptive loop."""
        async with self.pool.acquire() as conn:
            t_name = (
                await conn.fetchval(
                    "SELECT full_name FROM profiles WHERE id = $1 AND tenant_id = $2",
                    teacher_id,
                    tenant_id,
                )
                or "Docente"
            )

            all_sections, active_sec_ids = await self._resolve_authorized_sections(
                conn,
                tenant_id=tenant_id,
                teacher_id=teacher_id,
                role=role,
                section_id=section_id,
            )

            if not active_sec_ids:
                return TeacherDashboardResponse(
                    teacher_name=t_name,
                    total_students=0,
                    total_courses=0,
                    total_sections=len(all_sections),
                    published_activities=0,
                    total_attempts=0,
                    total_answers=0,
                    average_accuracy=None,
                    active_recommendations_count=0,
                    completed_reviews_count=0,
                    proficiency_distribution=ProficiencyDistributionItem(),
                    students_requiring_reinforcement=[],
                    students_on_track=[],
                    sections=all_sections,
                    sample_size_students=0,
                    sample_size_events=0,
                    period_start=None,
                    period_end=None,
                    low_sample_warning=True,
                )

            unique_courses = {
                s.course_id for s in all_sections if s.id in active_sec_ids
            }

            total_students = (
                await conn.fetchval(
                    "SELECT COUNT(DISTINCT student_id)::int FROM enrollments WHERE section_id = ANY($1::uuid[]) AND tenant_id = $2",
                    active_sec_ids,
                    tenant_id,
                )
                or 0
            )

            published_acts = (
                await conn.fetchval(
                    """
                    SELECT COUNT(DISTINCT a.id)::int
                    FROM activities a
                    JOIN activity_sections acts ON acts.activity_id = a.id
                    WHERE acts.section_id = ANY($1::uuid[]) AND a.tenant_id = $2 AND a.status = 'published';
                    """,
                    active_sec_ids,
                    tenant_id,
                )
                or 0
            )

            observed_summary = await self._fetch_observed_summary(
                conn, tenant_id=tenant_id, active_sec_ids=active_sec_ids
            )
            predictive_summary = await self._fetch_predictive_summary(
                conn, tenant_id=tenant_id, active_sec_ids=active_sec_ids
            )
            adaptive_cycle = await self._fetch_adaptive_cycle_summary(
                conn, tenant_id=tenant_id, active_sec_ids=active_sec_ids
            )

            recs_status = adaptive_cycle.recommendations_by_status
            active_recs_count = recs_status.pending + recs_status.in_progress
            completed_recs_count = recs_status.completed

            # Student roster accuracy ranking (observed answers first, then completed attempt scores)
            roster_rows = await conn.fetch(
                """
                SELECT
                    p.id AS student_id,
                    p.full_name,
                    p.student_code,
                    s.name AS section_name,
                    COUNT(DISTINCT qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_attempts,
                    AVG(qa.score) FILTER (WHERE qa.status = 'completed')::float AS avg_score,
                    COUNT(ae.id)::int AS total_answers,
                    COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_answers
                FROM enrollments e
                JOIN profiles p ON e.student_id = p.id
                JOIN sections s ON e.section_id = s.id
                LEFT JOIN quiz_attempts qa ON qa.enrollment_id = e.id
                LEFT JOIN answer_events ae ON ae.attempt_id = qa.id AND ae.tenant_id = $2
                WHERE e.section_id = ANY($1::uuid[]) AND e.tenant_id = $2
                GROUP BY p.id, p.full_name, p.student_code, s.name
                ORDER BY p.full_name ASC;
                """,
                active_sec_ids,
                tenant_id,
            )

            # Deduplicate by student across sections for proficiency classification
            student_agg: dict[uuid.UUID, dict[str, Any]] = {}
            for r in roster_rows:
                st_id = r["student_id"]
                tot_ans = int(r["total_answers"] or 0)
                cor_ans = int(r["correct_answers"] or 0)
                comp_att = int(r["completed_attempts"] or 0)
                acc = (
                    round((cor_ans / tot_ans) * 100.0, 1)
                    if tot_ans > 0
                    else (
                        round(float(r["avg_score"]), 1)
                        if comp_att > 0 and r["avg_score"] is not None
                        else None
                    )
                )
                prev = student_agg.get(st_id)
                if prev is None or (acc is not None and (prev["acc"] is None or tot_ans > prev["tot_ans"])):
                    student_agg[st_id] = {
                        "id": st_id,
                        "name": r["full_name"],
                        "code": r["student_code"],
                        "section_name": r["section_name"],
                        "acc": acc,
                        "tot_ans": tot_ans,
                        "comp_att": comp_att,
                    }

            req_support = 0
            in_prog = 0
            consolidated = 0
            insufficient_ev = 0
            reinforce_candidates: list[TeacherStudentQuickItem] = []
            on_track_candidates: list[TeacherStudentQuickItem] = []

            for st in student_agg.values():
                acc = st["acc"]
                sample_n = st["tot_ans"] if st["tot_ans"] > 0 else st["comp_att"]
                if acc is None or sample_n == 0:
                    insufficient_ev += 1
                    continue

                item = TeacherStudentQuickItem(
                    id=st["id"],
                    name=st["name"],
                    code=st["code"],
                    section_name=st["section_name"],
                    accuracy=acc,
                    sample_size=sample_n,
                    low_sample_warning=sample_n < 5,
                )
                if acc < 65.0:
                    req_support += 1
                    reinforce_candidates.append(item)
                elif acc < 80.0:
                    in_prog += 1
                else:
                    consolidated += 1
                    on_track_candidates.append(item)

            reinforce_candidates.sort(key=lambda x: (x.accuracy if x.accuracy is not None else 999.0, x.name))
            on_track_candidates.sort(key=lambda x: (-(x.accuracy if x.accuracy is not None else 0.0), x.name))

            root_sample_students = observed_summary.participating_students
            root_sample_events = (
                observed_summary.total_answers
                if observed_summary.total_answers > 0
                else observed_summary.completed_attempts
            )
            overall_accuracy = (
                observed_summary.average_accuracy
                if observed_summary.total_answers > 0
                else observed_summary.average_score
            )

            return TeacherDashboardResponse(
                teacher_name=t_name,
                total_students=total_students,
                total_courses=len(unique_courses),
                total_sections=len(active_sec_ids),
                published_activities=published_acts,
                total_attempts=observed_summary.completed_attempts,
                total_answers=observed_summary.total_answers,
                average_accuracy=overall_accuracy,
                active_recommendations_count=active_recs_count,
                completed_reviews_count=completed_recs_count,
                proficiency_distribution=ProficiencyDistributionItem(
                    requiring_reinforcement=req_support,
                    in_progress=in_prog,
                    consolidated=consolidated,
                    insufficient_evidence=insufficient_ev,
                ),
                students_requiring_reinforcement=reinforce_candidates[:5],
                students_on_track=on_track_candidates[:5],
                sections=all_sections,
                sample_size_students=root_sample_students,
                sample_size_events=root_sample_events,
                period_start=observed_summary.period_start,
                period_end=observed_summary.period_end,
                low_sample_warning=compute_low_sample_warning(
                    root_sample_students, root_sample_events
                ),
                observed_summary=observed_summary,
                predictive_summary=predictive_summary,
                adaptive_cycle=adaptive_cycle,
            )

    async def get_teacher_courses(
        self,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        role: str,
    ) -> list[TeacherCourseDetail]:
        """Fetch courses assigned to teacher with authorized sections, units, and KCs."""
        async with self.pool.acquire() as conn:
            c_sql = """
                SELECT DISTINCT c.id, c.code, c.name, c.description, c.is_active
                FROM courses c
                JOIN sections s ON c.id = s.course_id
                WHERE c.tenant_id = $1
            """
            c_params: list[Any] = [tenant_id]
            if role == "teacher":
                c_params.append(teacher_id)
                c_sql += f" AND s.teacher_id = ${len(c_params)}"
            c_sql += " ORDER BY c.name"

            course_rows = await conn.fetch(c_sql, *c_params)
            result: list[TeacherCourseDetail] = []

            for cr in course_rows:
                c_id = cr["id"]

                sec_sql = """
                    SELECT s.id, s.name, s.course_id, c.name AS course_name,
                           COUNT(e.id)::int AS students_count
                    FROM sections s
                    JOIN courses c ON s.course_id = c.id
                    LEFT JOIN enrollments e ON s.id = e.section_id AND e.tenant_id = $2
                    WHERE s.course_id = $1 AND s.tenant_id = $2
                """
                sec_params: list[Any] = [c_id, tenant_id]
                if role == "teacher":
                    sec_params.append(teacher_id)
                    sec_sql += f" AND s.teacher_id = ${len(sec_params)}"
                sec_sql += " GROUP BY s.id, s.name, s.course_id, c.name ORDER BY s.name"

                sec_rows = await conn.fetch(sec_sql, *sec_params)
                sections = [
                    TeacherSectionSummary(
                        id=sr["id"],
                        name=sr["name"],
                        course_id=sr["course_id"],
                        course_name=sr["course_name"],
                        students_count=sr["students_count"],
                    )
                    for sr in sec_rows
                ]

                unit_rows = await conn.fetch(
                    "SELECT id, title, order_index FROM units WHERE course_id = $1 AND tenant_id = $2 ORDER BY order_index",
                    c_id,
                    tenant_id,
                )
                units: list[TeacherUnitItem] = []
                for ur in unit_rows:
                    u_id = ur["id"]
                    kc_rows = await conn.fetch(
                        """
                        SELECT
                            kc.id, kc.name, kc.difficulty_prior::float AS difficulty_prior,
                            (SELECT COUNT(*)::int FROM microcontents WHERE knowledge_component_id = kc.id AND tenant_id = $2) AS micro_cnt,
                            (SELECT COUNT(*)::int FROM microcontents WHERE knowledge_component_id = kc.id AND tenant_id = $2 AND is_published = true) AS pub_micro_cnt,
                            (SELECT COUNT(*)::int FROM questions WHERE knowledge_component_id = kc.id AND tenant_id = $2 AND is_active = true) AS q_cnt,
                            (
                                SELECT COUNT(DISTINCT a.id)::int
                                FROM activities a
                                JOIN activity_questions aq ON aq.activity_id = a.id
                                JOIN questions q ON q.id = aq.question_id
                                WHERE q.knowledge_component_id = kc.id
                                  AND a.tenant_id = $2
                                  AND a.status = 'published'
                                  AND a.is_active = true
                                  AND a.activity_type IN ('practice', 'remediation', 'retention_check')
                            ) AS pub_act_cnt
                        FROM knowledge_components kc
                        WHERE kc.unit_id = $1 AND kc.tenant_id = $2
                        ORDER BY kc.name
                        """,
                        u_id,
                        tenant_id,
                    )
                    kcs = [
                        TeacherKCDetailItem(
                            id=kr["id"],
                            name=kr["name"],
                            difficulty_prior=kr["difficulty_prior"],
                            microcontents_count=kr["micro_cnt"],
                            published_microcontents_count=kr["pub_micro_cnt"],
                            questions_count=kr["q_cnt"],
                            published_activities_count=kr["pub_act_cnt"],
                        )
                        for kr in kc_rows
                    ]
                    units.append(
                        TeacherUnitItem(
                            id=ur["id"],
                            title=ur["title"],
                            order_index=ur["order_index"],
                            kcs=kcs,
                        )
                    )

                act_count = (
                    await conn.fetchval(
                        "SELECT COUNT(*)::int FROM activities WHERE course_id = $1 AND tenant_id = $2 AND status = 'published'",
                        c_id,
                        tenant_id,
                    )
                    or 0
                )

                micro_count = (
                    await conn.fetchval(
                        """
                        SELECT COUNT(m.id)::int
                        FROM microcontents m
                        JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                        JOIN units u ON kc.unit_id = u.id
                        WHERE u.course_id = $1 AND m.tenant_id = $2
                        """,
                        c_id,
                        tenant_id,
                    )
                    or 0
                )

                result.append(
                    TeacherCourseDetail(
                        course_id=c_id,
                        code=cr["code"],
                        name=cr["name"],
                        description=cr["description"],
                        is_active=cr["is_active"],
                        sections=sections,
                        units=units,
                        published_activities_count=act_count,
                        microcontents_count=micro_count,
                    )
                )

            return result

    async def get_teacher_students(
        self,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        role: str,
        section_id: uuid.UUID | None = None,
        search: str | None = None,
    ) -> list[TeacherStudentRecord]:
        """Fetch student roster for teacher's authorized sections without PII leakage."""
        async with self.pool.acquire() as conn:
            _, active_sec_ids = await self._resolve_authorized_sections(
                conn,
                tenant_id=tenant_id,
                teacher_id=teacher_id,
                role=role,
                section_id=section_id,
            )

            if not active_sec_ids:
                return []

            roster_sql = """
                SELECT
                    p.id AS student_id,
                    p.student_code,
                    e.student_id_pseudo,
                    p.full_name,
                    s.id AS section_id,
                    s.name AS section_name,
                    c.id AS course_id,
                    c.name AS course_name,
                    COUNT(DISTINCT qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_activities,
                    COUNT(ae.id)::int AS total_answers,
                    COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_answers,
                    AVG(qa.score) FILTER (WHERE qa.status = 'completed')::float AS avg_score,
                    (
                        SELECT COUNT(*)::int
                        FROM recommendations r
                        JOIN knowledge_components kc2 ON kc2.id = r.knowledge_component_id
                        JOIN units u2 ON u2.id = kc2.unit_id
                        WHERE r.student_id = p.id
                          AND r.tenant_id = $1
                          AND u2.course_id = c.id
                          AND r.status IN ('pending', 'delivered', 'in_progress')
                    ) AS active_recs,
                    (
                        SELECT COUNT(*)::int
                        FROM recommendations r
                        JOIN knowledge_components kc2 ON kc2.id = r.knowledge_component_id
                        JOIN units u2 ON u2.id = kc2.unit_id
                        WHERE r.student_id = p.id
                          AND r.tenant_id = $1
                          AND u2.course_id = c.id
                          AND r.status = 'completed'
                    ) AS completed_recs,
                    MAX(ae.event_timestamp) AS last_active_at
                FROM enrollments e
                JOIN profiles p ON e.student_id = p.id
                JOIN sections s ON e.section_id = s.id
                JOIN courses c ON c.id = s.course_id
                LEFT JOIN quiz_attempts qa ON qa.enrollment_id = e.id
                LEFT JOIN answer_events ae ON ae.attempt_id = qa.id AND ae.tenant_id = $1
                WHERE e.section_id = ANY($2::uuid[]) AND e.tenant_id = $1
            """
            r_params: list[Any] = [tenant_id, active_sec_ids]

            if search:
                r_params.append(f"%{search}%")
                roster_sql += f" AND (p.full_name ILIKE ${len(r_params)} OR p.student_code ILIKE ${len(r_params)})"

            roster_sql += (
                " GROUP BY p.id, p.student_code, e.student_id_pseudo, p.full_name,"
                " s.id, s.name, c.id, c.name ORDER BY p.full_name, s.name"
            )
            rows = await conn.fetch(roster_sql, *r_params)

            # Batch-fetch predictive estimates per (student_id, course_id)
            pred_rows = await conn.fetch(
                """
                WITH stu_kcs AS (
                    SELECT DISTINCT e.student_id, s.course_id, kc.id AS kc_id
                    FROM enrollments e
                    JOIN sections s ON s.id = e.section_id
                    JOIN units u ON u.course_id = s.course_id
                    JOIN knowledge_components kc ON kc.unit_id = u.id
                    WHERE e.section_id = ANY($1::uuid[]) AND e.tenant_id = $2
                )
                SELECT
                    sk.student_id,
                    sk.course_id,
                    sks.p_mastery::float AS p_mastery,
                    COALESCE(sks.total_interactions, 0)::int AS total_interactions,
                    sks.last_updated_at,
                    lp.predicted_recall_probability::float AS estimated_retention,
                    lp.model_version,
                    lp.created_at AS predicted_at
                FROM stu_kcs sk
                LEFT JOIN student_knowledge_states sks
                  ON sks.student_id = sk.student_id
                 AND sks.knowledge_component_id = sk.kc_id
                 AND sks.tenant_id = $2
                LEFT JOIN LATERAL (
                    SELECT p.predicted_recall_probability, mv.version AS model_version, p.created_at
                    FROM predictions p
                    LEFT JOIN model_versions mv ON mv.id = p.model_version_id
                    WHERE p.student_id = sk.student_id
                      AND p.knowledge_component_id = sk.kc_id
                      AND p.tenant_id = $2
                    ORDER BY p.created_at DESC
                    LIMIT 1
                ) lp ON true
                WHERE sks.id IS NOT NULL OR lp.predicted_recall_probability IS NOT NULL;
                """,
                active_sec_ids,
                tenant_id,
            )

            pred_map: dict[tuple[uuid.UUID, uuid.UUID], list[Any]] = {}
            for pr in pred_rows:
                pred_map.setdefault((pr["student_id"], pr["course_id"]), []).append(pr)

            result: list[TeacherStudentRecord] = []
            for r in rows:
                tot_ans = int(r["total_answers"] or 0)
                cor_ans = int(r["correct_answers"] or 0)
                comp_acts = int(r["completed_activities"] or 0)

                if tot_ans > 0:
                    acc: float | None = round((cor_ans / tot_ans) * 100.0, 1)
                elif comp_acts > 0 and r["avg_score"] is not None:
                    acc = round(float(r["avg_score"]), 1)
                else:
                    acc = None

                has_evidence = tot_ans > 0 or comp_acts > 0
                status = _classify_student_status(acc, has_evidence)
                sample_events = tot_ans if tot_ans > 0 else comp_acts

                kc_preds = pred_map.get((r["student_id"], r["course_id"]), [])
                pred_snapshot = self._aggregate_student_predictive_snapshot(kc_preds)

                result.append(
                    TeacherStudentRecord(
                        student_id=r["student_id"],
                        student_code=r["student_code"],
                        student_id_pseudo=r["student_id_pseudo"],
                        full_name=r["full_name"],
                        section_id=r["section_id"],
                        section_name=r["section_name"],
                        course_id=r["course_id"],
                        course_name=r["course_name"],
                        completed_activities=comp_acts,
                        total_answers=tot_ans,
                        observed_accuracy=acc,
                        status=status,
                        active_recommendations_count=int(r["active_recs"] or 0),
                        completed_reviews_count=int(r["completed_recs"] or 0),
                        sample_size_events=sample_events,
                        low_sample_warning=sample_events < 15,
                        last_active_at=r["last_active_at"],
                        predictive_summary=pred_snapshot,
                    )
                )

            return result

    @staticmethod
    def _aggregate_student_predictive_snapshot(
        rows: list[Any],
    ) -> TeacherStudentPredictiveSnapshot:
        """Aggregate per-KC predictive rows into a clean student predictive snapshot."""
        if not rows:
            return TeacherStudentPredictiveSnapshot()

        p_masteries = [float(r["p_mastery"]) for r in rows if r["p_mastery"] is not None]
        est_rets = [
            float(r["estimated_retention"])
            for r in rows
            if r["estimated_retention"] is not None
        ]
        interactions_sum = sum(int(r["total_interactions"] or 0) for r in rows)
        avg_mastery = (
            round(sum(p_masteries) / len(p_masteries), 3) if p_masteries else None
        )
        avg_ret = round(sum(est_rets) / len(est_rets), 3) if est_rets else None

        eff_p = avg_ret if avg_ret is not None else avg_mastery
        band = map_retention_band(eff_p, interactions_sum)

        latest_version: str | None = None
        latest_version_ts: datetime | None = None
        last_est_at: datetime | None = None
        for r in rows:
            row_ts = r["predicted_at"] or r["last_updated_at"]
            if row_ts is not None and (last_est_at is None or row_ts > last_est_at):
                last_est_at = row_ts
            if (
                r["model_version"]
                and r["predicted_at"] is not None
                and (latest_version_ts is None or r["predicted_at"] > latest_version_ts)
            ):
                latest_version_ts = r["predicted_at"]
                latest_version = r["model_version"]

        return TeacherStudentPredictiveSnapshot(
            average_p_mastery=avg_mastery,
            average_estimated_retention=avg_ret,
            retention_band=band,
            kcs_with_estimates=len(rows),
            latest_model_version=latest_version,
            last_estimated_at=last_est_at,
            disclaimer_code=DEFAULT_PREDICTIVE_DISCLAIMER_CODE,
        )

    async def get_teacher_student_detail(
        self,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        role: str,
        student_id: uuid.UUID,
        section_id: uuid.UUID | None = None,
    ) -> TeacherStudentDetailResponse:
        """Fetch authorized per-student follow-up separating observed performance from predictive estimates."""
        async with self.pool.acquire() as conn:
            # Verify teacher-section ownership (or tenant admin access) for this student
            enr_sql = """
                SELECT
                    e.id AS enrollment_id,
                    e.student_id_pseudo,
                    s.id AS section_id,
                    s.name AS section_name,
                    s.course_id,
                    c.name AS course_name,
                    p.id AS student_id,
                    p.full_name,
                    p.student_code
                FROM enrollments e
                JOIN sections s ON s.id = e.section_id
                JOIN courses c ON c.id = s.course_id
                JOIN profiles p ON p.id = e.student_id
                WHERE e.student_id = $1
                  AND e.tenant_id = $2
                  AND s.tenant_id = $2
                  AND p.tenant_id = $2
            """
            params: list[Any] = [student_id, tenant_id]
            if role == "teacher":
                params.append(teacher_id)
                enr_sql += f" AND s.teacher_id = ${len(params)}"
            if section_id is not None:
                params.append(section_id)
                enr_sql += f" AND s.id = ${len(params)}"
            enr_sql += " ORDER BY c.name, s.name;"

            enr_rows = await conn.fetch(enr_sql, *params)
            if not enr_rows:
                raise KeyError("Estudiante no encontrado en tus secciones asignadas.")

            auth_enrollment_ids = [r["enrollment_id"] for r in enr_rows]
            auth_course_ids = list({r["course_id"] for r in enr_rows})
            first_row = enr_rows[0]

            # Count section peers only for section metadata if helpful
            sec_list = [
                TeacherSectionSummary(
                    id=r["section_id"],
                    name=r["section_name"],
                    course_id=r["course_id"],
                    course_name=r["course_name"],
                    students_count=1,
                )
                for r in enr_rows
            ]

            # 1. Observed attempt history scoped to authorized enrollments
            hist_rows = await conn.fetch(
                """
                SELECT
                    qa.id AS attempt_id,
                    a.id AS activity_id,
                    a.title AS activity_title,
                    a.activity_type::text AS activity_type,
                    c.name AS course_name,
                    s.name AS section_name,
                    qa.attempt_number,
                    qa.status::text AS status,
                    qa.origin::text AS origin,
                    qa.score::float AS score,
                    qa.correct_answers,
                    qa.total_questions,
                    qa.started_at,
                    qa.completed_at,
                    qa.adaptation_status::text AS adaptation_status
                FROM quiz_attempts qa
                JOIN enrollments e ON e.id = qa.enrollment_id
                JOIN sections s ON s.id = e.section_id
                JOIN activities a ON a.id = qa.activity_id
                JOIN courses c ON c.id = a.course_id
                WHERE e.id = ANY($1::uuid[]) AND qa.tenant_id = $2
                ORDER BY qa.started_at DESC;
                """,
                auth_enrollment_ids,
                tenant_id,
            )

            activity_history = [
                TeacherStudentActivityHistoryItem(
                    attempt_id=hr["attempt_id"],
                    activity_id=hr["activity_id"],
                    activity_title=hr["activity_title"],
                    activity_type=hr["activity_type"],
                    course_name=hr["course_name"],
                    section_name=hr["section_name"],
                    attempt_number=hr["attempt_number"],
                    status=hr["status"],
                    origin=hr["origin"],
                    score=round(float(hr["score"]), 1) if hr["score"] is not None else None,
                    correct_answers=hr["correct_answers"],
                    total_questions=hr["total_questions"],
                    started_at=hr["started_at"],
                    completed_at=hr["completed_at"],
                    adaptation_status=hr["adaptation_status"],
                )
                for hr in hist_rows
            ]

            completed_hist = [h for h in activity_history if h.status == "completed"]
            score_evolution = [
                ScoreEvolutionItem(
                    date=h.completed_at.strftime("%d %b") if h.completed_at else h.started_at.strftime("%d %b"),
                    accuracy=round(float(h.score or 0.0), 1),
                    activity_title=h.activity_title,
                )
                for h in sorted(
                    completed_hist,
                    key=lambda x: x.completed_at or x.started_at,
                )[-20:]
            ]

            # 2. Per-KC breakdown (observed metrics + predictive estimates strictly separated)
            kc_rows = await conn.fetch(
                """
                WITH scoped_answers AS (
                    SELECT
                        ae.knowledge_component_id AS kc_id,
                        ae.id AS event_id,
                        ae.attempt_id,
                        ae.is_correct,
                        ae.event_timestamp
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    WHERE qa.enrollment_id = ANY($3::uuid[])
                      AND qa.tenant_id = $2
                      AND ae.student_id = $1
                      AND ae.tenant_id = $2
                ),
                kc_obs AS (
                    SELECT
                        kc_id,
                        COUNT(event_id)::int AS total_answers,
                        COUNT(event_id) FILTER (WHERE is_correct = true)::int AS correct_answers,
                        COUNT(DISTINCT attempt_id)::int AS attempts_count,
                        MIN(event_timestamp) AS min_ans_ts,
                        MAX(event_timestamp) AS last_activity_at
                    FROM scoped_answers
                    GROUP BY kc_id
                )
                SELECT
                    kc.id AS kc_id,
                    kc.name AS kc_name,
                    u.title AS unit_title,
                    c.name AS course_name,
                    COALESCE(ko.total_answers, 0)::int AS total_answers,
                    COALESCE(ko.correct_answers, 0)::int AS correct_answers,
                    COALESCE(ko.attempts_count, 0)::int AS attempts_count,
                    ko.min_ans_ts,
                    ko.last_activity_at,
                    (
                        SELECT COUNT(*)::int
                        FROM recommendations r
                        WHERE r.student_id = $1
                          AND r.tenant_id = $2
                          AND r.knowledge_component_id = kc.id
                          AND r.status = 'completed'
                    ) AS completed_reviews,
                    sks.p_mastery::float AS p_mastery,
                    sks.confidence::float AS confidence,
                    COALESCE(sks.total_interactions, 0)::int AS total_interactions,
                    sks.last_updated_at AS sks_updated_at,
                    lp.predicted_recall_probability::float AS estimated_retention,
                    lp.model_version,
                    lp.created_at AS prediction_estimated_at
                FROM knowledge_components kc
                JOIN units u ON u.id = kc.unit_id
                JOIN courses c ON c.id = u.course_id
                LEFT JOIN kc_obs ko ON ko.kc_id = kc.id
                LEFT JOIN student_knowledge_states sks
                  ON sks.student_id = $1
                 AND sks.knowledge_component_id = kc.id
                 AND sks.tenant_id = $2
                LEFT JOIN LATERAL (
                    SELECT p.predicted_recall_probability, mv.version AS model_version, p.created_at
                    FROM predictions p
                    LEFT JOIN model_versions mv ON mv.id = p.model_version_id
                    WHERE p.student_id = $1
                      AND p.knowledge_component_id = kc.id
                      AND p.tenant_id = $2
                    ORDER BY p.created_at DESC
                    LIMIT 1
                ) lp ON true
                WHERE c.id = ANY($4::uuid[])
                  AND kc.tenant_id = $2
                  AND kc.is_active = true
                ORDER BY c.name ASC, u.order_index ASC, kc.name ASC;
                """,
                student_id,
                tenant_id,
                auth_enrollment_ids,
                auth_course_ids,
            )

            kc_breakdown: list[TeacherStudentKCDetail] = []
            pred_rows_for_snapshot: list[dict[str, Any]] = []
            total_answers_sum = 0
            correct_answers_sum = 0
            all_period_pairs: list[tuple[datetime | None, datetime | None]] = []

            for kr in kc_rows:
                tot = int(kr["total_answers"] or 0)
                cor = int(kr["correct_answers"] or 0)
                total_answers_sum += tot
                correct_answers_sum += cor
                all_period_pairs.append((kr["min_ans_ts"], kr["last_activity_at"]))

                obs_acc_ratio = round((cor / tot), 4) if tot > 0 else 0.0
                obs_metrics = KCObservedMetrics(
                    attempts_count=int(kr["attempts_count"] or 0),
                    total_answers=tot,
                    correct_answers=cor,
                    observed_accuracy=obs_acc_ratio,
                    completed_reviews=int(kr["completed_reviews"] or 0),
                    last_activity_at=kr["last_activity_at"],
                )

                est_ret = kr["estimated_retention"]
                p_mast = kr["p_mastery"]
                eff_p = est_ret if est_ret is not None else p_mast
                band = map_retention_band(eff_p, max(tot, int(kr["total_interactions"] or 0)))

                pred_est = KCPredictiveEstimate(
                    p_mastery=p_mast,
                    estimated_retention=est_ret,
                    confidence=kr["confidence"],
                    retention_band=band,
                    model_version=kr["model_version"],
                    estimated_at=kr["prediction_estimated_at"] or kr["sks_updated_at"],
                    disclaimer_code=DEFAULT_PREDICTIVE_DISCLAIMER_CODE,
                )

                if p_mast is not None or est_ret is not None:
                    pred_rows_for_snapshot.append(
                        {
                            "p_mastery": p_mast,
                            "estimated_retention": est_ret,
                            "total_interactions": max(tot, int(kr["total_interactions"] or 0)),
                            "model_version": kr["model_version"],
                            "predicted_at": kr["prediction_estimated_at"],
                            "last_updated_at": kr["sks_updated_at"],
                        }
                    )

                kc_stu = 1 if tot > 0 else 0
                kc_breakdown.append(
                    TeacherStudentKCDetail(
                        knowledge_component_id=kr["kc_id"],
                        knowledge_component_name=kr["kc_name"],
                        course_name=kr["course_name"],
                        unit_title=kr["unit_title"],
                        observed_metrics=obs_metrics,
                        predictive_estimate=pred_est,
                        sample_size_students=kc_stu,
                        sample_size_events=tot,
                        period_start=kr["min_ans_ts"],
                        period_end=kr["last_activity_at"],
                        low_sample_warning=compute_low_sample_warning(kc_stu, tot),
                    )
                )

            # 3. Recommendations scoped to authorized courses (never raw decision_reason)
            rec_rows = await conn.fetch(
                """
                SELECT
                    r.id,
                    r.knowledge_component_id,
                    kc.name AS kc_name,
                    m.title AS microcontent_title,
                    r.status::text AS status,
                    r.selection_method::text AS selection_method,
                    r.requires_quiz,
                    r.linked_activity_id,
                    r.policy_version,
                    r.created_at,
                    r.started_at,
                    r.completed_at,
                    r.expires_at,
                    mv.version AS model_version,
                    p.predicted_recall_probability::float AS current_p,
                    (p.predicted_forgetting_time_seconds / 86400.0)::float AS decay_days,
                    p.prediction_status::text AS avail_status,
                    COALESCE(sks.total_interactions, 0)::int AS total_interactions
                FROM recommendations r
                JOIN knowledge_components kc ON kc.id = r.knowledge_component_id
                JOIN units u ON u.id = kc.unit_id
                JOIN microcontents m ON m.id = r.microcontent_id
                LEFT JOIN predictions p ON p.id = r.prediction_id
                LEFT JOIN model_versions mv ON mv.id = p.model_version_id
                LEFT JOIN student_knowledge_states sks
                  ON sks.student_id = r.student_id
                 AND sks.knowledge_component_id = r.knowledge_component_id
                 AND sks.tenant_id = $2
                WHERE r.student_id = $1
                  AND r.tenant_id = $2
                  AND u.course_id = ANY($3::uuid[])
                ORDER BY r.created_at DESC
                LIMIT 30;
                """,
                student_id,
                tenant_id,
                auth_course_ids,
            )

            recommendations = [
                TeacherStudentRecommendationItem(
                    id=rr["id"],
                    knowledge_component_id=rr["knowledge_component_id"],
                    knowledge_component_name=rr["kc_name"],
                    microcontent_title=rr["microcontent_title"],
                    status=rr["status"],
                    selection_method=rr["selection_method"],
                    reason_code=map_reason_code(
                        selection_method=rr["selection_method"],
                        availability_status=rr["avail_status"],
                        current_p=rr["current_p"],
                        tau=settings.DEFAULT_TAU_THRESHOLD,
                        decay_days=rr["decay_days"],
                    ),
                    retention_band=map_retention_band(
                        p_recall=rr["current_p"],
                        total_interactions=int(rr["total_interactions"] or 0),
                    ),
                    requires_quiz=bool(rr["requires_quiz"]),
                    linked_activity_id=rr["linked_activity_id"],
                    policy_version=rr["policy_version"],
                    model_version=rr["model_version"],
                    created_at=rr["created_at"],
                    started_at=rr["started_at"],
                    completed_at=rr["completed_at"],
                    expires_at=rr["expires_at"],
                )
                for rr in rec_rows
            ]

            study_secs = (
                await conn.fetchval(
                    """
                    SELECT COALESCE(SUM(cee.duration_seconds), 0)::float
                    FROM content_exposure_events cee
                    JOIN knowledge_components kc ON kc.id = cee.knowledge_component_id
                    JOIN units u ON u.id = kc.unit_id
                    WHERE cee.student_id = $1
                      AND cee.tenant_id = $2
                      AND u.course_id = ANY($3::uuid[]);
                    """,
                    student_id,
                    tenant_id,
                    auth_course_ids,
                )
                or 0.0
            )

            scores_list = [h.score for h in completed_hist if h.score is not None]
            avg_score = (
                round(sum(scores_list) / len(scores_list), 1) if scores_list else None
            )
            obs_acc = (
                round((correct_answers_sum / total_answers_sum) * 100.0, 1)
                if total_answers_sum > 0
                else avg_score
            )
            has_evidence = total_answers_sum > 0 or len(completed_hist) > 0

            att_dates = [
                (h.started_at, h.completed_at or h.started_at) for h in activity_history
            ]
            period_start, period_end = _merge_period_bounds(*all_period_pairs, *att_dates)

            completed_reviews = sum(1 for r in recommendations if r.status == "completed")
            active_recs = sum(
                1 for r in recommendations if r.status in ("pending", "delivered", "in_progress")
            )

            sample_students = 1 if (total_answers_sum > 0 or len(activity_history) > 0) else 0
            sample_events = total_answers_sum if total_answers_sum > 0 else len(completed_hist)

            return TeacherStudentDetailResponse(
                student_id=first_row["student_id"],
                student_code=first_row["student_code"],
                student_id_pseudo=first_row["student_id_pseudo"],
                full_name=first_row["full_name"],
                sections=sec_list,
                observed_summary=TeacherStudentObservedSummary(
                    completed_activities=len(completed_hist),
                    total_attempts=len(activity_history),
                    total_answers=total_answers_sum,
                    correct_answers=correct_answers_sum,
                    observed_accuracy=obs_acc,
                    average_score=avg_score,
                    status=_classify_student_status(obs_acc, has_evidence),
                    completed_reviews_count=completed_reviews,
                    active_recommendations_count=active_recs,
                    total_study_minutes=round(float(study_secs) / 60.0),
                    last_active_at=period_end,
                ),
                predictive_summary=self._aggregate_student_predictive_snapshot(
                    pred_rows_for_snapshot
                ),
                kc_breakdown=kc_breakdown,
                activity_history=activity_history,
                score_evolution=score_evolution,
                recommendations=recommendations,
                sample_size_students=sample_students,
                sample_size_events=sample_events,
                period_start=period_start,
                period_end=period_end,
                low_sample_warning=compute_low_sample_warning(
                    sample_students, sample_events
                ),
            )

    async def get_teacher_reports(
        self,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        role: str,
        section_id: uuid.UUID | None = None,
        course_id: uuid.UUID | None = None,
    ) -> TeacherReportsResponse:
        """Generate telemetry reports with sample-size rigor, top error questions, and adaptive tracking."""
        async with self.pool.acquire() as conn:
            all_sections, active_sec_ids = await self._resolve_authorized_sections(
                conn,
                tenant_id=tenant_id,
                teacher_id=teacher_id,
                role=role,
                section_id=section_id,
                course_id=course_id,
            )

            empty_score_dist = [
                ScoreDistributionBucket(
                    label=label,
                    min_score=min_s,
                    max_score=max_s,
                    attempts_count=0,
                    students_count=0,
                    percentage=0.0,
                )
                for label, min_s, max_s, _ in _SCORE_BUCKETS
            ]

            if not active_sec_ids:
                return TeacherReportsResponse(
                    ai_insight=None,
                    sections_summary=[],
                    mastery_heatmap=HeatmapData(kcs=[], rows=[]),
                    kc_performance_overview=[],
                    retention_growth_trajectory=[],
                    top_error_questions=[],
                    score_distribution=empty_score_dist,
                    observed_summary=TeacherObservedSummary(),
                    predictive_summary=TeacherPredictiveSummary(),
                    adaptive_cycle=AdaptiveCycleSummary(),
                    sample_size_students=0,
                    sample_size_events=0,
                    period_start=None,
                    period_end=None,
                    low_sample_warning=True,
                )

            active_sec_map = {s.id: s for s in all_sections if s.id in active_sec_ids}

            # 1. Section summaries with sample-size metadata
            sec_metrics_rows = await conn.fetch(
                """
                WITH sec_attempts AS (
                    SELECT e.section_id,
                           COUNT(qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_attempts,
                           AVG(qa.score) FILTER (WHERE qa.status = 'completed')::float AS avg_score,
                           COUNT(DISTINCT qa.student_id) FILTER (WHERE qa.status = 'completed')::int AS att_students,
                           MIN(qa.started_at) AS min_att_ts,
                           MAX(COALESCE(qa.completed_at, qa.started_at)) AS max_att_ts
                    FROM enrollments e
                    JOIN quiz_attempts qa ON qa.enrollment_id = e.id
                    WHERE e.section_id = ANY($1::uuid[]) AND qa.tenant_id = $2
                    GROUP BY e.section_id
                ),
                sec_answers AS (
                    SELECT e.section_id,
                           COUNT(ae.id)::int AS total_answers,
                           COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_answers,
                           COUNT(DISTINCT ae.student_id)::int AS ans_students,
                           MIN(ae.event_timestamp) AS min_ans_ts,
                           MAX(ae.event_timestamp) AS max_ans_ts
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE e.section_id = ANY($1::uuid[]) AND ae.tenant_id = $2
                    GROUP BY e.section_id
                ),
                sec_reviews AS (
                    SELECT s.id AS section_id,
                           COUNT(DISTINCT r.id)::int AS reviews_completed
                    FROM sections s
                    JOIN enrollments e ON e.section_id = s.id AND e.tenant_id = $2
                    JOIN units u ON u.course_id = s.course_id
                    JOIN knowledge_components kc ON kc.unit_id = u.id
                    JOIN recommendations r
                      ON r.student_id = e.student_id
                     AND r.knowledge_component_id = kc.id
                     AND r.tenant_id = $2
                     AND r.status = 'completed'
                    WHERE s.id = ANY($1::uuid[])
                    GROUP BY s.id
                )
                SELECT s.id AS section_id,
                       COALESCE(sa.completed_attempts, 0)::int AS completed_attempts,
                       sa.avg_score,
                       COALESCE(sa.att_students, 0)::int AS att_students,
                       sa.min_att_ts,
                       sa.max_att_ts,
                       COALESCE(sans.total_answers, 0)::int AS total_answers,
                       COALESCE(sans.correct_answers, 0)::int AS correct_answers,
                       COALESCE(sans.ans_students, 0)::int AS ans_students,
                       sans.min_ans_ts,
                       sans.max_ans_ts,
                       COALESCE(sr.reviews_completed, 0)::int AS reviews_completed
                FROM sections s
                LEFT JOIN sec_attempts sa ON sa.section_id = s.id
                LEFT JOIN sec_answers sans ON sans.section_id = s.id
                LEFT JOIN sec_reviews sr ON sr.section_id = s.id
                WHERE s.id = ANY($1::uuid[])
                ORDER BY s.name ASC;
                """,
                active_sec_ids,
                tenant_id,
            )

            sections_summary: list[SectionReportsMetric] = []
            for mr in sec_metrics_rows:
                sec_info = active_sec_map.get(mr["section_id"])
                if not sec_info:
                    continue
                tot_ans = int(mr["total_answers"] or 0)
                cor_ans = int(mr["correct_answers"] or 0)
                comp_att = int(mr["completed_attempts"] or 0)
                sample_students = max(int(mr["ans_students"] or 0), int(mr["att_students"] or 0))
                sample_events = tot_ans if tot_ans > 0 else comp_att
                p_start, p_end = _merge_period_bounds(
                    (mr["min_ans_ts"], mr["max_ans_ts"]),
                    (mr["min_att_ts"], mr["max_att_ts"]),
                )
                avg_acc = round((cor_ans / tot_ans) * 100.0, 1) if tot_ans > 0 else None
                avg_sc = (
                    round(float(mr["avg_score"]), 1)
                    if comp_att > 0 and mr["avg_score"] is not None
                    else None
                )
                sections_summary.append(
                    SectionReportsMetric(
                        section_id=sec_info.id,
                        section_name=sec_info.name,
                        course_id=sec_info.course_id,
                        course_name=sec_info.course_name,
                        students_count=sec_info.students_count,
                        completed_attempts=comp_att,
                        total_answers=tot_ans,
                        average_score=avg_sc,
                        average_accuracy=avg_acc,
                        reviews_completed=int(mr["reviews_completed"] or 0),
                        sample_size_students=sample_students,
                        sample_size_events=sample_events,
                        period_start=p_start,
                        period_end=p_end,
                        low_sample_warning=compute_low_sample_warning(
                            sample_students, sample_events
                        ),
                    )
                )

            # 2. All active KCs across active sections with observed + predictive aggregates
            kc_agg_rows = await conn.fetch(
                """
                WITH section_kcs AS (
                    SELECT DISTINCT
                        kc.id AS kc_id,
                        kc.name AS kc_name,
                        u.title AS unit_title,
                        u.order_index AS unit_order,
                        c.id AS course_id,
                        c.name AS course_name
                    FROM knowledge_components kc
                    JOIN units u ON kc.unit_id = u.id
                    JOIN courses c ON c.id = u.course_id
                    JOIN sections s ON s.course_id = c.id
                    WHERE s.id = ANY($1::uuid[])
                      AND kc.tenant_id = $2
                      AND kc.is_active = true
                ),
                kc_obs AS (
                    SELECT
                        ae.knowledge_component_id AS kc_id,
                        COUNT(ae.id)::int AS total_answers,
                        COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_answers,
                        COUNT(DISTINCT ae.student_id)::int AS students_evaluated,
                        MIN(ae.event_timestamp) AS period_start,
                        MAX(ae.event_timestamp) AS period_end
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE e.section_id = ANY($1::uuid[]) AND ae.tenant_id = $2
                    GROUP BY ae.knowledge_component_id
                ),
                kc_revs AS (
                    SELECT r.knowledge_component_id AS kc_id,
                           COUNT(DISTINCT r.id)::int AS completed_reviews
                    FROM recommendations r
                    JOIN enrollments e ON e.student_id = r.student_id AND e.tenant_id = $2
                    WHERE e.section_id = ANY($1::uuid[])
                      AND r.tenant_id = $2
                      AND r.status = 'completed'
                    GROUP BY r.knowledge_component_id
                )
                SELECT
                    sk.kc_id,
                    sk.kc_name,
                    sk.unit_title,
                    sk.course_name,
                    COALESCE(ko.total_answers, 0)::int AS total_answers,
                    COALESCE(ko.correct_answers, 0)::int AS correct_answers,
                    COALESCE(ko.students_evaluated, 0)::int AS students_evaluated,
                    ko.period_start,
                    ko.period_end,
                    COALESCE(kr.completed_reviews, 0)::int AS completed_reviews
                FROM section_kcs sk
                LEFT JOIN kc_obs ko ON ko.kc_id = sk.kc_id
                LEFT JOIN kc_revs kr ON kr.kc_id = sk.kc_id
                ORDER BY sk.course_name ASC, sk.unit_order ASC, sk.kc_name ASC;
                """,
                active_sec_ids,
                tenant_id,
            )

            # Per-KC predictive estimates across active section enrollments
            kc_pred_rows = await conn.fetch(
                """
                WITH scoped_pairs AS (
                    SELECT DISTINCT e.student_id, kc.id AS kc_id
                    FROM enrollments e
                    JOIN sections s ON s.id = e.section_id
                    JOIN units u ON u.course_id = s.course_id
                    JOIN knowledge_components kc ON kc.unit_id = u.id
                    WHERE s.id = ANY($1::uuid[]) AND e.tenant_id = $2 AND kc.tenant_id = $2
                )
                SELECT
                    sp.kc_id,
                    sp.student_id,
                    sks.p_mastery::float AS p_mastery,
                    COALESCE(sks.total_interactions, 0)::int AS total_interactions,
                    sks.last_updated_at,
                    lp.predicted_recall_probability::float AS estimated_retention,
                    lp.model_version,
                    lp.created_at AS predicted_at
                FROM scoped_pairs sp
                LEFT JOIN student_knowledge_states sks
                  ON sks.student_id = sp.student_id
                 AND sks.knowledge_component_id = sp.kc_id
                 AND sks.tenant_id = $2
                LEFT JOIN LATERAL (
                    SELECT p.predicted_recall_probability, mv.version AS model_version, p.created_at
                    FROM predictions p
                    LEFT JOIN model_versions mv ON mv.id = p.model_version_id
                    WHERE p.student_id = sp.student_id
                      AND p.knowledge_component_id = sp.kc_id
                      AND p.tenant_id = $2
                    ORDER BY p.created_at DESC
                    LIMIT 1
                ) lp ON true
                WHERE sks.id IS NOT NULL OR lp.predicted_recall_probability IS NOT NULL;
                """,
                active_sec_ids,
                tenant_id,
            )
            kc_pred_map: dict[uuid.UUID, list[Any]] = {}
            for pr in kc_pred_rows:
                kc_pred_map.setdefault(pr["kc_id"], []).append(pr)

            kc_perf: list[KCPerformanceItem] = []
            lowest_kc_name: str | None = None
            lowest_kc_acc = 101.0
            lowest_kc_low_sample = True

            for kr in kc_agg_rows:
                tot = int(kr["total_answers"] or 0)
                cor = int(kr["correct_answers"] or 0)
                stu_cnt = int(kr["students_evaluated"] or 0)
                acc = round((cor / tot) * 100.0, 1) if tot > 0 else None
                low_w = compute_low_sample_warning(stu_cnt, tot)

                pred_rows_kc = kc_pred_map.get(kr["kc_id"], [])
                snap = self._aggregate_student_predictive_snapshot(pred_rows_kc)
                kc_pred_summary = TeacherKCPredictiveSummary(
                    students_with_estimates=len({p["student_id"] for p in pred_rows_kc}),
                    average_p_mastery=snap.average_p_mastery,
                    average_estimated_retention=snap.average_estimated_retention,
                    retention_band=snap.retention_band,
                    model_version=snap.latest_model_version,
                    last_estimated_at=snap.last_estimated_at,
                    disclaimer_code=DEFAULT_PREDICTIVE_DISCLAIMER_CODE,
                )

                kc_perf.append(
                    KCPerformanceItem(
                        kc_id=kr["kc_id"],
                        kc_name=kr["kc_name"],
                        course_name=kr["course_name"],
                        unit_title=kr["unit_title"],
                        average_accuracy=acc,
                        students_evaluated=stu_cnt,
                        observed_metrics=TeacherKCObservedMetrics(
                            students_evaluated=stu_cnt,
                            total_answers=tot,
                            correct_answers=cor,
                            observed_accuracy=acc,
                            completed_reviews=int(kr["completed_reviews"] or 0),
                        ),
                        predictive_estimate=kc_pred_summary,
                        sample_size_students=stu_cnt,
                        sample_size_events=tot,
                        period_start=kr["period_start"],
                        period_end=kr["period_end"],
                        low_sample_warning=low_w,
                    )
                )
                if acc is not None and tot > 0 and acc < lowest_kc_acc:
                    lowest_kc_acc = acc
                    lowest_kc_name = kr["kc_name"]
                    lowest_kc_low_sample = low_w

            # 3. Heatmap (Students x KCs, scoped to active sections)
            heatmap_kcs = [HeatmapKCItem(id=k.kc_id, name=k.kc_name) for k in kc_perf[:20]]
            stu_rows = await conn.fetch(
                """
                SELECT DISTINCT p.id, p.full_name, p.student_code, s.name AS section_name
                FROM enrollments e
                JOIN profiles p ON e.student_id = p.id
                JOIN sections s ON e.section_id = s.id
                WHERE e.section_id = ANY($1::uuid[]) AND e.tenant_id = $2
                ORDER BY p.full_name
                LIMIT 60;
                """,
                active_sec_ids,
                tenant_id,
            )

            heatmap_student_rows: list[HeatmapStudentRow] = []
            for st in stu_rows:
                st_id = st["id"]
                acc_rows = await conn.fetch(
                    """
                    SELECT
                        ae.knowledge_component_id AS kc_id,
                        COUNT(ae.id)::int AS total_ans,
                        COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_ans
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE ae.student_id = $1
                      AND ae.tenant_id = $2
                      AND e.section_id = ANY($3::uuid[])
                    GROUP BY ae.knowledge_component_id;
                    """,
                    st_id,
                    tenant_id,
                    active_sec_ids,
                )
                kc_acc_map: dict[str, dict[str, Any]] = {}
                for ar in acc_rows:
                    tot = int(ar["total_ans"] or 0)
                    cor = int(ar["correct_ans"] or 0)
                    if tot <= 0:
                        continue
                    pct = round((cor / tot) * 100.0, 1)
                    st_label = (
                        "consolidated"
                        if pct >= 80.0
                        else ("proficient" if pct >= 65.0 else "support")
                    )
                    kc_acc_map[str(ar["kc_id"])] = {
                        "accuracy": pct,
                        "status": st_label,
                        "sample_size": tot,
                    }

                heatmap_student_rows.append(
                    HeatmapStudentRow(
                        student_id=st_id,
                        student_name=st["full_name"],
                        student_code=st["student_code"],
                        section_name=st["section_name"],
                        kcs=kc_acc_map,
                    )
                )

            # 4. Top error questions with sample size
            q_err_rows = await conn.fetch(
                """
                WITH latest_events AS (
                    SELECT DISTINCT ON (ae.attempt_id, ae.question_id)
                           ae.question_id,
                           ae.knowledge_component_id,
                           ae.student_id,
                           ae.is_correct,
                           ae.event_timestamp,
                           qa.activity_id
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE e.section_id = ANY($1::uuid[]) AND ae.tenant_id = $2
                    ORDER BY ae.attempt_id, ae.question_id, ae.event_timestamp DESC, ae.question_sequence DESC
                )
                SELECT
                    q.id AS question_id,
                    q.question_text,
                    q.knowledge_component_id,
                    kc.name AS kc_name,
                    (ARRAY_AGG(le.activity_id ORDER BY le.event_timestamp DESC))[1] AS latest_activity_id,
                    (ARRAY_AGG(a.title ORDER BY le.event_timestamp DESC))[1] AS latest_activity_title,
                    COUNT(*)::int AS total_answers,
                    COUNT(*) FILTER (WHERE le.is_correct = false)::int AS incorrect_answers,
                    COUNT(*) FILTER (WHERE le.is_correct = true)::int AS correct_answers,
                    COUNT(DISTINCT le.student_id)::int AS sample_size_students,
                    MIN(le.event_timestamp) AS period_start,
                    MAX(le.event_timestamp) AS period_end
                FROM latest_events le
                JOIN questions q ON q.id = le.question_id
                JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
                LEFT JOIN activities a ON a.id = le.activity_id
                GROUP BY q.id, q.question_text, q.knowledge_component_id, kc.name
                HAVING COUNT(*) > 0
                ORDER BY (COUNT(*) FILTER (WHERE le.is_correct = false)::float / COUNT(*)::float) DESC,
                         COUNT(*) FILTER (WHERE le.is_correct = false) DESC,
                         COUNT(*) DESC,
                         q.id ASC
                LIMIT 10;
                """,
                active_sec_ids,
                tenant_id,
            )
            top_error_questions: list[TeacherQuestionErrorMetric] = []
            for qr in q_err_rows:
                tot = int(qr["total_answers"] or 0)
                inc = int(qr["incorrect_answers"] or 0)
                cor = int(qr["correct_answers"] or 0)
                stu_cnt = int(qr["sample_size_students"] or 0)
                top_error_questions.append(
                    TeacherQuestionErrorMetric(
                        question_id=qr["question_id"],
                        question_text=qr["question_text"],
                        knowledge_component_id=qr["knowledge_component_id"],
                        knowledge_component_name=qr["kc_name"],
                        activity_id=qr["latest_activity_id"],
                        activity_title=qr["latest_activity_title"],
                        total_answers=tot,
                        incorrect_answers=inc,
                        correct_answers=cor,
                        error_rate=round((inc / tot) * 100.0, 1) if tot > 0 else None,
                        accuracy_rate=round((cor / tot) * 100.0, 1) if tot > 0 else None,
                        sample_size_students=stu_cnt,
                        sample_size_events=tot,
                        period_start=qr["period_start"],
                        period_end=qr["period_end"],
                        low_sample_warning=compute_low_sample_warning(stu_cnt, tot),
                    )
                )

            # 5. Observed score distribution across completed attempts
            score_rows = await conn.fetch(
                """
                SELECT qa.score::float AS score, qa.student_id
                FROM quiz_attempts qa
                JOIN enrollments e ON e.id = qa.enrollment_id
                WHERE e.section_id = ANY($1::uuid[])
                  AND qa.tenant_id = $2
                  AND qa.status = 'completed'
                  AND qa.score IS NOT NULL;
                """,
                active_sec_ids,
                tenant_id,
            )
            total_scored = len(score_rows)
            score_distribution: list[ScoreDistributionBucket] = []
            for label, min_s, max_s, inclusive_top in _SCORE_BUCKETS:
                matched = [
                    r["student_id"]
                    for r in score_rows
                    if (
                        min_s <= float(r["score"]) <= max_s
                        if inclusive_top
                        else min_s <= float(r["score"]) < (min_s + 10.0 if min_s >= 60.0 else 60.0)
                    )
                ]
                cnt = len(matched)
                score_distribution.append(
                    ScoreDistributionBucket(
                        label=label,
                        min_score=min_s,
                        max_score=max_s,
                        attempts_count=cnt,
                        students_count=len(set(matched)),
                        percentage=(
                            round((cnt / total_scored) * 100.0, 1)
                            if total_scored > 0
                            else 0.0
                        ),
                    )
                )

            # 6. Observed weekly trajectory (last 5 calendar weeks, scoped strictly to active sections)
            weekly_rows = await conn.fetch(
                """
                WITH week_bounds AS (
                    SELECT (date_trunc('week', now()) - (n || ' weeks')::interval) AS week_start
                    FROM generate_series(4, 0, -1) AS n
                ),
                scoped_answers AS (
                    SELECT ae.event_timestamp, ae.is_correct, ae.student_id
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE ae.tenant_id = $1 AND e.section_id = ANY($2::uuid[])
                )
                SELECT
                    wb.week_start,
                    wb.week_start + interval '1 week' AS week_end,
                    COUNT(sa.student_id)::int AS total_answers,
                    COUNT(sa.student_id) FILTER (WHERE sa.is_correct = true)::int AS correct_answers,
                    COUNT(DISTINCT sa.student_id)::int AS sample_size_students
                FROM week_bounds wb
                LEFT JOIN scoped_answers sa
                    ON sa.event_timestamp >= wb.week_start
                   AND sa.event_timestamp < wb.week_start + interval '1 week'
                GROUP BY wb.week_start
                ORDER BY wb.week_start ASC;
                """,
                tenant_id,
                active_sec_ids,
            )

            growth_trajectory: list[GrowthTrajectoryItem] = []
            for row in weekly_rows:
                tot_ans = int(row["total_answers"] or 0)
                cor_ans = int(row["correct_answers"] or 0)
                stu_cnt = int(row["sample_size_students"] or 0)
                growth_trajectory.append(
                    GrowthTrajectoryItem(
                        period=row["week_start"].strftime("%d/%m"),
                        historical_observed=(
                            round((cor_ans / tot_ans) * 100.0, 1) if tot_ans > 0 else None
                        ),
                        sample_size=tot_ans,
                        sample_size_students=stu_cnt,
                        sample_size_events=tot_ans,
                        period_start=row["week_start"] if tot_ans > 0 else None,
                        period_end=row["week_end"] if tot_ans > 0 else None,
                        low_sample_warning=compute_low_sample_warning(stu_cnt, tot_ans),
                    )
                )

            observed_summary = await self._fetch_observed_summary(
                conn, tenant_id=tenant_id, active_sec_ids=active_sec_ids
            )
            predictive_summary = await self._fetch_predictive_summary(
                conn, tenant_id=tenant_id, active_sec_ids=active_sec_ids
            )
            adaptive_cycle = await self._fetch_adaptive_cycle_summary(
                conn, tenant_id=tenant_id, active_sec_ids=active_sec_ids
            )

            # 7. Experimental Activity Type Breakdown (separating diagnostic / practice / post-tests)
            act_type_rows = await conn.fetch(
                """
                WITH scoped_activities AS (
                    SELECT DISTINCT a.id, a.activity_type::text AS activity_type
                    FROM activities a
                    JOIN activity_sections acts ON acts.activity_id = a.id
                    WHERE acts.section_id = ANY($1::uuid[])
                      AND a.tenant_id = $2
                      AND a.status = 'published'
                      AND a.is_active = true
                ),
                attempt_agg AS (
                    SELECT
                        sa.activity_type,
                        COUNT(DISTINCT qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_attempts,
                        AVG(qa.score) FILTER (WHERE qa.status = 'completed')::float AS average_score
                    FROM scoped_activities sa
                    LEFT JOIN quiz_attempts qa ON qa.activity_id = sa.id AND qa.tenant_id = $2
                    LEFT JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE qa.id IS NULL OR e.section_id = ANY($1::uuid[])
                    GROUP BY sa.activity_type
                ),
                answer_agg AS (
                    SELECT
                        sa.activity_type,
                        COUNT(ae.id)::int AS total_answers,
                        COUNT(ae.id) FILTER (WHERE ae.is_correct = true)::int AS correct_answers,
                        COUNT(DISTINCT ae.student_id)::int AS sample_size_students,
                        MIN(ae.event_timestamp) AS period_start,
                        MAX(ae.event_timestamp) AS period_end
                    FROM scoped_activities sa
                    LEFT JOIN answer_events ae ON ae.activity_id = sa.id AND ae.tenant_id = $2
                    LEFT JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    LEFT JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE ae.id IS NULL OR e.section_id = ANY($1::uuid[])
                    GROUP BY sa.activity_type
                )
                SELECT
                    sa.activity_type,
                    COUNT(DISTINCT sa.id)::int AS activities_count,
                    COALESCE(att.completed_attempts, 0)::int AS completed_attempts,
                    att.average_score,
                    COALESCE(ans.total_answers, 0)::int AS total_answers,
                    COALESCE(ans.correct_answers, 0)::int AS correct_answers,
                    COALESCE(ans.sample_size_students, 0)::int AS sample_size_students,
                    ans.period_start,
                    ans.period_end
                FROM scoped_activities sa
                LEFT JOIN attempt_agg att ON att.activity_type = sa.activity_type
                LEFT JOIN answer_agg ans ON ans.activity_type = sa.activity_type
                GROUP BY
                    sa.activity_type,
                    att.completed_attempts,
                    att.average_score,
                    ans.total_answers,
                    ans.correct_answers,
                    ans.sample_size_students,
                    ans.period_start,
                    ans.period_end
                ORDER BY sa.activity_type ASC;
                """,
                active_sec_ids,
                tenant_id,
            )

            activity_type_breakdown: list[ActivityTypeBreakdownItem] = []
            for tr in act_type_rows:
                tot_ans = int(tr["total_answers"] or 0)
                cor_ans = int(tr["correct_answers"] or 0)
                comp_att = int(tr["completed_attempts"] or 0)
                stu_cnt = int(tr["sample_size_students"] or 0)
                ev_cnt = tot_ans if tot_ans > 0 else comp_att
                activity_type_breakdown.append(
                    ActivityTypeBreakdownItem(
                        activity_type=str(tr["activity_type"]),
                        activities_count=int(tr["activities_count"] or 0),
                        completed_attempts=comp_att,
                        average_score=(
                            round(float(tr["average_score"]), 1)
                            if tr["average_score"] is not None
                            else None
                        ),
                        average_accuracy=(
                            round((cor_ans / tot_ans) * 100.0, 1) if tot_ans > 0 else None
                        ),
                        sample_size_students=stu_cnt,
                        sample_size_events=ev_cnt,
                        period_start=tr["period_start"],
                        period_end=tr["period_end"],
                        low_sample_warning=compute_low_sample_warning(stu_cnt, ev_cnt),
                    )
                )

            root_sample_students = observed_summary.participating_students
            root_sample_events = (
                observed_summary.total_answers
                if observed_summary.total_answers > 0
                else observed_summary.completed_attempts
            )
            root_low_sample = compute_low_sample_warning(
                root_sample_students, root_sample_events
            )

            insight: TeacherAiInsight | None = None
            if lowest_kc_name is not None and observed_summary.total_answers > 0:
                caution_note = (
                    " (Nota: muestra aún reducida; interpretar con cautela estadística.)"
                    if lowest_kc_low_sample
                    else ""
                )
                insight = TeacherAiInsight(
                    title="Resumen de Precisión Observada",
                    message=(
                        f"El componente '{lowest_kc_name}' registra la menor precisión observada "
                        f"({lowest_kc_acc}%).{caution_note}"
                    ),
                    recommended_focus_kc=lowest_kc_name,
                )

            return TeacherReportsResponse(
                ai_insight=insight,
                sections_summary=sections_summary,
                mastery_heatmap=HeatmapData(kcs=heatmap_kcs, rows=heatmap_student_rows),
                kc_performance_overview=kc_perf,
                retention_growth_trajectory=growth_trajectory,
                top_error_questions=top_error_questions,
                score_distribution=score_distribution,
                activity_type_breakdown=activity_type_breakdown,
                observed_summary=observed_summary,
                predictive_summary=predictive_summary,
                adaptive_cycle=adaptive_cycle,
                sample_size_students=root_sample_students,
                sample_size_events=root_sample_events,
                period_start=observed_summary.period_start,
                period_end=observed_summary.period_end,
                low_sample_warning=root_low_sample,
            )
