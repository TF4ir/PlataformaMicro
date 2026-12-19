"""PostgreSQL Repository for Student Learning Flow, Attempts, and Immutable Answer Events (Milestone M4)."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import asyncpg

from app.adaptation.adaptation_engine import (
    map_reason_code,
    map_retention_band,
    resolve_canonical_quiz_activity,
)
from app.adaptation.study_guard import (
    NON_ADAPTIVE_ACTIVITY_TYPES,
    PRACTICE_ACTIVITY_TYPES,
    fetch_student_study_guard,
)
from app.core.config import settings
from app.schemas.activities import (
    ActivityType,
    AttemptStatus,
    FeedbackPolicy,
    QuestionOptionPublic,
    StudyConditionEnum,
)
from app.schemas.adaptation import (
    ColdStartContext,
    LearningOriginEnum,
    MicrocontentSummary,
    PlanStateEnum,
    RecommendationItemResponse,
    RecommendationMethodEnum,
    RecommendationStatusEnum,
)
from app.schemas.learning import (
    AdaptationProcessSummary,
    AnswerFeedback,
    AttemptEvaluationSummary,
    AttemptQuestionReview,
    AttemptResultsResponse,
    KCResultSummary,
    RecommendationTransitionSummary,
    RelearningStatusSummary,
    ScoreEvolutionItem,
    StartAttemptResponse,
    StudentActivityDetail,
    StudentActivityListItem,
    StudentAnalyticsSummary,
    StudentCourseCard,
    StudentCourseItem,
    StudentDashboardResponse,
    StudentProgressActivityHistory,
    StudentProgressDetailResponse,
    StudentQuestionItem,
    SubmitAnswerRequest,
    SubmitAnswerResponse,
    SubmitAttemptResponse,
    UpcomingReviewItem,
)

logger = logging.getLogger(__name__)


class LearningRepository:
    """Handles persistence and transactions for Student Learning sessions and immutable answer_events."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    @asynccontextmanager
    async def _connection_scope(
        self,
        conn: asyncpg.Connection | None = None,
    ) -> AsyncIterator[asyncpg.Connection]:
        """Provide existing connection or acquire a leased connection from the pool."""
        if conn is not None:
            yield conn
        else:
            async with self.pool.acquire() as acquired_conn:
                yield acquired_conn

    async def list_student_courses(
        self,
        tenant_id: UUID,
        student_id: UUID,
        conn: asyncpg.Connection | None = None,
    ) -> list[StudentCourseItem]:
        """Fetch courses and assigned sections for the authenticated student."""
        async with self._connection_scope(conn) as active_conn:
            query = """
            SELECT DISTINCT c.id AS course_id, c.code AS course_code,
                   c.name AS course_name, c.description,
                   s.id AS section_id, s.name AS section_name,
                   s.study_condition::text AS study_condition
            FROM enrollments e
            JOIN sections s ON s.id = e.section_id
            JOIN courses c ON c.id = s.course_id
            WHERE e.tenant_id = $1 AND e.student_id = $2 AND c.is_active = true
            ORDER BY c.name ASC;
            """
            rows = await active_conn.fetch(query, tenant_id, student_id)
            return [
                StudentCourseItem(
                    course_id=r["course_id"],
                    course_code=r["course_code"],
                    course_name=r["course_name"],
                    description=r["description"],
                    section_id=r["section_id"],
                    section_name=r["section_name"],
                    study_condition=StudyConditionEnum(r["study_condition"]),
                )
                for r in rows
            ]

    async def list_student_activities(
        self,
        tenant_id: UUID,
        student_id: UUID,
        conn: asyncpg.Connection | None = None,
    ) -> list[StudentActivityListItem]:
        """List published activities for the student's enrolled sections."""
        async with self._connection_scope(conn) as active_conn:
            query = """
            SELECT a.id AS activity_id, a.title, a.description, a.course_id,
                   c.name AS course_name, s.id AS section_id, s.name AS section_name,
                   a.activity_type::text, a.feedback_policy::text,
                   a.max_attempts, a.time_limit_minutes, a.available_from,
                   a.available_until, a.mastery_criterion_percent, a.published_at,
                   COUNT(qa.id) AS attempts_count,
                   (
                       SELECT qa2.id FROM quiz_attempts qa2
                       WHERE qa2.activity_id = a.id AND qa2.student_id = $2
                       ORDER BY qa2.started_at DESC LIMIT 1
                   ) AS latest_attempt_id,
                   (
                       SELECT qa2.status::text FROM quiz_attempts qa2
                       WHERE qa2.activity_id = a.id AND qa2.student_id = $2
                       ORDER BY qa2.started_at DESC LIMIT 1
                   ) AS latest_attempt_status,
                   (
                       SELECT qa2.score FROM quiz_attempts qa2
                       WHERE qa2.activity_id = a.id AND qa2.student_id = $2
                       ORDER BY qa2.started_at DESC LIMIT 1
                   ) AS latest_score
            FROM activities a
            JOIN courses c ON c.id = a.course_id
            JOIN activity_sections acts ON acts.activity_id = a.id
            JOIN sections s ON s.id = acts.section_id
            JOIN enrollments e ON e.section_id = s.id AND e.student_id = $2
            LEFT JOIN quiz_attempts qa ON qa.activity_id = a.id AND qa.student_id = $2
            WHERE a.tenant_id = $1
              AND a.status = 'published'
              AND a.is_active = true
            GROUP BY a.id, c.name, s.id, s.name
            ORDER BY a.published_at DESC NULLS LAST, a.created_at DESC;
            """
            rows = await active_conn.fetch(query, tenant_id, student_id)

            now = datetime.now(UTC)
            guard = await fetch_student_study_guard(active_conn, tenant_id, student_id, now=now)
            results: list[StudentActivityListItem] = []
            for r in rows:
                attempts_count = r["attempts_count"]
                max_attempts = r["max_attempts"]

                # Availability check (including strict quarantine block)
                is_available = True
                if r["available_from"] and now < r["available_from"]:
                    is_available = False
                if r["available_until"] and now > r["available_until"]:
                    is_available = False
                if guard.quarantine_active and r["activity_type"] in PRACTICE_ACTIVITY_TYPES:
                    is_available = False

                can_attempt = is_available and (attempts_count < max_attempts)

                latest_score = float(r["latest_score"]) if r["latest_score"] is not None else None
                latest_status = AttemptStatus(r["latest_attempt_status"]) if r["latest_attempt_status"] else None
                mastery_crit = (
                    float(r["mastery_criterion_percent"])
                    if r["mastery_criterion_percent"] is not None
                    else None
                )

                results.append(
                    StudentActivityListItem(
                        activity_id=r["activity_id"],
                        title=r["title"],
                        description=r["description"],
                        course_id=r["course_id"],
                        course_name=r["course_name"],
                        section_id=r["section_id"],
                        section_name=r["section_name"],
                        activity_type=ActivityType(r["activity_type"]),
                        feedback_policy=FeedbackPolicy(r["feedback_policy"]),
                        max_attempts=max_attempts,
                        time_limit_minutes=r["time_limit_minutes"],
                        available_from=r["available_from"],
                        available_until=r["available_until"],
                        mastery_criterion_percent=mastery_crit,
                        published_at=r["published_at"],
                        attempts_count=attempts_count,
                        can_attempt=can_attempt,
                        latest_attempt_id=r["latest_attempt_id"],
                        latest_attempt_status=latest_status,
                        latest_score=latest_score,
                    )
                )

            return results

    async def get_student_activity_detail(
        self,
        tenant_id: UUID,
        student_id: UUID,
        activity_id: UUID,
        conn: asyncpg.Connection | None = None,
    ) -> StudentActivityDetail:
        """Fetch sanitized activity detail and questions for student (no answers or explanations)."""
        async with self._connection_scope(conn) as active_conn:
            # Verify enrollment in an assigned section
            act_row = await active_conn.fetchrow(
                """
                SELECT a.id, a.title, a.description, a.course_id, c.name AS course_name,
                       a.activity_type::text, a.feedback_policy::text,
                       a.time_limit_minutes, a.max_attempts, a.status, a.is_active,
                       a.available_from, a.available_until, a.mastery_criterion_percent
                FROM activities a
                JOIN courses c ON c.id = a.course_id
                JOIN activity_sections acts ON acts.activity_id = a.id
                JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $2
                WHERE a.id = $1 AND a.tenant_id = $3;
                """,
                activity_id,
                student_id,
                tenant_id,
            )
            if not act_row:
                raise KeyError(f"Activity {activity_id} not accessible for student.")

            if act_row["status"] != "published" or not act_row["is_active"]:
                raise PermissionError(f"Activity {activity_id} is not currently published.")

            now = datetime.now(UTC)
            # Check for active in_progress attempt
            active_attempt = await active_conn.fetchval(
                """
                SELECT id FROM quiz_attempts
                WHERE activity_id = $1 AND student_id = $2 AND status = 'in_progress'
                ORDER BY started_at DESC LIMIT 1;
                """,
                activity_id,
                student_id,
            )

            # Strict quarantine gate: block preview/access before available_from
            if act_row["available_from"] is not None and now < act_row["available_from"]:
                raise PermissionError(
                    "ACTIVITY_NOT_YET_AVAILABLE: Esta evaluación aún no está disponible según el calendario programado."
                )
            if (
                act_row["available_until"] is not None
                and now > act_row["available_until"]
                and active_attempt is None
            ):
                raise PermissionError(
                    "El periodo de disponibilidad para esta actividad ha concluido."
                )

            guard = await fetch_student_study_guard(active_conn, tenant_id, student_id, now=now)
            if (
                guard.quarantine_active
                and act_row["activity_type"] in PRACTICE_ACTIVITY_TYPES
                and active_attempt is None
            ):
                raise PermissionError(
                    "QUARANTINE_ACTIVE: La práctica adaptativa está en pausa durante el periodo previo a la evaluación diferida."
                )

            # Fetch sanitized questions
            q_rows = await active_conn.fetch(
                """
                SELECT aq.order_index, q.id, q.question_text, q.question_type
                FROM activity_questions aq
                JOIN questions q ON q.id = aq.question_id
                WHERE aq.activity_id = $1 AND q.is_active = true
                ORDER BY aq.order_index ASC;
                """,
                activity_id,
            )

            questions: list[StudentQuestionItem] = []
            for qr in q_rows:
                q_id = qr["id"]
                # Options: id, option_text, order_index ONLY
                opt_rows = await active_conn.fetch(
                    """
                    SELECT id, option_text, order_index
                    FROM question_options
                    WHERE question_id = $1
                    ORDER BY order_index ASC;
                    """,
                    q_id,
                )
                options = [
                    QuestionOptionPublic(
                        id=opt["id"],
                        option_text=opt["option_text"],
                        order_index=opt["order_index"],
                    )
                    for opt in opt_rows
                ]

                questions.append(
                    StudentQuestionItem(
                        id=qr["id"],
                        question_text=qr["question_text"],
                        question_type=qr["question_type"],
                        order_index=qr["order_index"],
                        options=options,
                    )
                )

            return StudentActivityDetail(
                activity_id=act_row["id"],
                title=act_row["title"],
                description=act_row["description"],
                course_id=act_row["course_id"],
                course_name=act_row["course_name"],
                activity_type=ActivityType(act_row["activity_type"]),
                feedback_policy=FeedbackPolicy(act_row["feedback_policy"]),
                time_limit_minutes=act_row["time_limit_minutes"],
                max_attempts=act_row["max_attempts"],
                available_from=act_row["available_from"],
                available_until=act_row["available_until"],
                mastery_criterion_percent=(
                    float(act_row["mastery_criterion_percent"])
                    if act_row["mastery_criterion_percent"] is not None
                    else None
                ),
                questions=questions,
                active_attempt_id=active_attempt,
            )

    async def start_attempt(
        self,
        tenant_id: UUID,
        student_id: UUID,
        activity_id: UUID,
        idempotency_key: UUID | None = None,
        origin: LearningOriginEnum | str | None = None,
        recommendation_id: UUID | None = None,
    ) -> StartAttemptResponse:
        """Safely initialize or retrieve an in-progress quiz attempt with origin traceability."""
        async with self.pool.acquire() as conn, conn.transaction():
            # Validate origin & recommendation_id
            origin_val = origin
            rec_id = recommendation_id

            if origin_val in (LearningOriginEnum.RECOMMENDATION, "recommendation"):
                if not rec_id:
                    raise ValueError("recommendation_id is required when origin is 'recommendation'.")
            elif rec_id is not None and origin_val is None:
                origin_val = LearningOriginEnum.RECOMMENDATION
            elif origin_val is not None and origin_val not in (LearningOriginEnum.RECOMMENDATION, "recommendation"):
                if rec_id is not None:
                    raise ValueError("recommendation_id must be null when origin is not 'recommendation'.")
            else:
                origin_val = LearningOriginEnum.DIRECT

            if origin_val in (LearningOriginEnum.RECOMMENDATION, "recommendation") and rec_id is not None:
                rec_row = await conn.fetchrow(
                    """
                    SELECT id, student_id, tenant_id, requires_quiz, linked_activity_id, status::text AS status
                    FROM recommendations
                    WHERE id = $1;
                    """,
                    rec_id,
                )
                if not rec_row:
                    raise KeyError(f"Recommendation {rec_id} not found.")
                if rec_row["student_id"] != student_id or rec_row["tenant_id"] != tenant_id:
                    raise PermissionError(f"Recommendation {rec_id} does not belong to student.")
                if rec_row["linked_activity_id"] and rec_row["linked_activity_id"] != activity_id:
                    raise ValueError(f"Recommendation linked_activity_id does not match activity {activity_id}.")
                if rec_row["status"] not in ("in_progress", "pending"):
                    raise ValueError(f"Recommendation must be in_progress (current: {rec_row['status']}).")

            origin_str = origin_val.value if hasattr(origin_val, "value") else str(origin_val)

            # 1. Idempotency check if idempotency_key provided
            if idempotency_key:
                existing_by_key = await conn.fetchrow(
                    """
                    SELECT id, attempt_number, status::text, started_at, origin::text, recommendation_id
                    FROM quiz_attempts
                    WHERE idempotency_key = $1;
                    """,
                    idempotency_key,
                )
                if existing_by_key:
                    questions = (await self.get_student_activity_detail(tenant_id, student_id, activity_id, conn=conn)).questions
                    return StartAttemptResponse(
                        attempt_id=existing_by_key["id"],
                        activity_id=activity_id,
                        attempt_number=existing_by_key["attempt_number"],
                        status=AttemptStatus(existing_by_key["status"]),
                        started_at=existing_by_key["started_at"],
                        questions=questions,
                        origin=existing_by_key["origin"],
                        recommendation_id=existing_by_key["recommendation_id"],
                    )

            # 2. Check student's enrollment in a section assigned to this activity
            enrollment_row = await conn.fetchrow(
                """
                SELECT e.id AS enrollment_id, a.status, a.is_active,
                       a.activity_type::text AS activity_type,
                       a.available_from, a.available_until, a.max_attempts,
                       a.mastery_criterion_percent
                FROM activities a
                JOIN activity_sections acts ON acts.activity_id = a.id
                JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $2
                WHERE a.id = $1 AND a.tenant_id = $3;
                """,
                activity_id,
                student_id,
                tenant_id,
            )
            if not enrollment_row:
                raise PermissionError(f"Student {student_id} is not enrolled in any section assigned to activity {activity_id}.")

            if enrollment_row["status"] != "published" or not enrollment_row["is_active"]:
                raise PermissionError(f"Activity {activity_id} is not currently open.")

            now = datetime.now(UTC)
            if enrollment_row["available_from"] and now < enrollment_row["available_from"]:
                raise ValueError("La actividad aún no está disponible según el calendario programado.")
            if enrollment_row["available_until"] and now > enrollment_row["available_until"]:
                raise ValueError("El periodo de disponibilidad para esta actividad ha concluido.")

            guard = await fetch_student_study_guard(conn, tenant_id, student_id, now=now)
            if guard.quarantine_active and enrollment_row["activity_type"] in PRACTICE_ACTIVITY_TYPES:
                raise ValueError(
                    "QUARANTINE_ACTIVE: La práctica adaptativa está en pausa durante el periodo previo a la evaluación diferida."
                )

            if enrollment_row["activity_type"] == ActivityType.RELEARNING.value:
                already_met = await conn.fetchval(
                    """
                    SELECT EXISTS (
                        SELECT 1 FROM quiz_attempts
                        WHERE activity_id = $1 AND student_id = $2
                          AND status = 'completed' AND criterion_met = true
                    );
                    """,
                    activity_id,
                    student_id,
                )
                if already_met:
                    raise PermissionError(
                        "RELEARNING_CRITERION_ALREADY_MET: Ya alcanzaste el criterio de dominio en esta actividad de reaprendizaje."
                    )

            # 3. Check for existing in_progress attempt
            existing_active = await conn.fetchrow(
                """
                SELECT id, attempt_number, status::text, started_at, origin::text, recommendation_id
                FROM quiz_attempts
                WHERE activity_id = $1 AND student_id = $2 AND status = 'in_progress'
                ORDER BY started_at DESC LIMIT 1;
                """,
                activity_id,
                student_id,
            )
            if existing_active:
                questions = (await self.get_student_activity_detail(tenant_id, student_id, activity_id, conn=conn)).questions
                return StartAttemptResponse(
                    attempt_id=existing_active["id"],
                    activity_id=activity_id,
                    attempt_number=existing_active["attempt_number"],
                    status=AttemptStatus(existing_active["status"]),
                    started_at=existing_active["started_at"],
                    questions=questions,
                    origin=existing_active["origin"],
                    recommendation_id=existing_active["recommendation_id"],
                )

            # 4. Check max_attempts limit
            total_attempts = await conn.fetchval(
                "SELECT COUNT(*) FROM quiz_attempts WHERE activity_id = $1 AND student_id = $2;",
                activity_id,
                student_id,
            ) or 0
            max_allowed = enrollment_row["max_attempts"]
            if total_attempts >= max_allowed:
                raise PermissionError(f"Se ha alcanzado el límite máximo de intentos permitidos ({max_allowed}).")

            # 5. Insert new attempt
            attempt_number = total_attempts + 1
            key_to_use = idempotency_key or uuid4()
            ret_origin = origin_val
            ret_rec_id = rec_id

            try:
                async with conn.transaction():
                    attempt_row = await conn.fetchrow(
                        """
                        INSERT INTO quiz_attempts (
                            tenant_id, enrollment_id, activity_id, student_id,
                            attempt_number, status, idempotency_key, origin,
                            recommendation_id, started_at
                        ) VALUES (
                            $1, $2, $3, $4, $5, 'in_progress'::attempt_status_enum,
                            $6, $7::learning_origin_enum, $8, now()
                        )
                        RETURNING id, started_at;
                        """,
                        tenant_id,
                        enrollment_row["enrollment_id"],
                        activity_id,
                        student_id,
                        attempt_number,
                        key_to_use,
                        origin_str,
                        rec_id,
                    )
                attempt_id_ret = attempt_row["id"]
                started_at_ret = attempt_row["started_at"]
                ret_status = AttemptStatus.IN_PROGRESS
            except asyncpg.UniqueViolationError:
                existing_attempt = await conn.fetchrow(
                    """
                    SELECT id, attempt_number, status::text, started_at, origin::text, recommendation_id
                    FROM quiz_attempts
                    WHERE idempotency_key = $1
                       OR (activity_id = $2 AND student_id = $3 AND status = 'in_progress');
                    """,
                    key_to_use,
                    activity_id,
                    student_id,
                )
                if existing_attempt:
                    attempt_id_ret = existing_attempt["id"]
                    started_at_ret = existing_attempt["started_at"]
                    attempt_number = existing_attempt["attempt_number"]
                    ret_status = AttemptStatus(existing_attempt["status"])
                    ret_origin = existing_attempt["origin"]
                    ret_rec_id = existing_attempt["recommendation_id"]
                else:
                    raise

            questions = (await self.get_student_activity_detail(tenant_id, student_id, activity_id, conn=conn)).questions
            resolved_origin = (
                ret_origin
                if isinstance(ret_origin, LearningOriginEnum)
                else LearningOriginEnum(ret_origin)
                if ret_origin is not None
                else None
            )
            return StartAttemptResponse(
                attempt_id=attempt_id_ret,
                activity_id=activity_id,
                attempt_number=attempt_number,
                status=ret_status,
                started_at=started_at_ret,
                questions=questions,
                origin=resolved_origin,
                recommendation_id=ret_rec_id,
            )


    async def record_answer(
        self,
        tenant_id: UUID,
        student_id: UUID,
        attempt_id: UUID,
        payload: SubmitAnswerRequest,
    ) -> SubmitAnswerResponse:
        """Evaluate and persist answer into immutable answer_events table with strict idempotency."""
        effective_key = payload.idempotency_key or uuid4()

        async with self.pool.acquire() as conn, conn.transaction():
            # 1. Idempotency check: did we already record an event with this key?
            existing_event = await conn.fetchrow(
                """
                SELECT ae.id, ae.attempt_id, ae.question_id, ae.is_correct,
                       a.feedback_policy::text, q.explanation, aq.order_index
                FROM answer_events ae
                JOIN activities a ON a.id = ae.activity_id
                JOIN questions q ON q.id = ae.question_id
                LEFT JOIN activity_questions aq ON aq.activity_id = ae.activity_id AND aq.question_id = ae.question_id
                WHERE ae.idempotency_key = $1;
                """,
                effective_key,
            )
            if existing_event:
                is_corr = existing_event["is_correct"]
                policy = FeedbackPolicy(existing_event["feedback_policy"])
                feedback = None
                revealed_corr = None

                if policy == FeedbackPolicy.IMMEDIATE_WITH_EXPLANATION:
                    revealed_corr = is_corr
                    feedback = AnswerFeedback(
                        title="¡Respuesta correcta!" if is_corr else "Respuesta incorrecta",
                        explanation=existing_event["explanation"],
                    )

                next_idx = (
                    (existing_event["order_index"] + 1)
                    if existing_event["order_index"] is not None
                    else None
                )

                return SubmitAnswerResponse(
                    event_id=existing_event["id"],
                    attempt_id=existing_event["attempt_id"],
                    question_id=existing_event["question_id"],
                    is_correct=revealed_corr,
                    feedback=feedback,
                    attempt_completed=False,
                    next_question_index=next_idx,
                )

            # 2. Verify attempt exists, belongs to student, and is in_progress
            attempt = await conn.fetchrow(
                """
                SELECT qa.id, qa.activity_id, qa.attempt_number, qa.status::text,
                       qa.started_at, a.course_id, a.feedback_policy::text,
                       a.time_limit_minutes
                FROM quiz_attempts qa
                JOIN activities a ON a.id = qa.activity_id
                WHERE qa.id = $1 AND qa.student_id = $2 AND qa.tenant_id = $3;
                """,
                attempt_id,
                student_id,
                tenant_id,
            )
            if not attempt:
                raise KeyError(f"Attempt {attempt_id} not found or not owned by student.")

            if attempt["status"] != "in_progress":
                raise ValueError("Cannot submit answers to an already completed or abandoned attempt.")

            if attempt["time_limit_minutes"] is not None and attempt["started_at"] is not None:
                deadline = attempt["started_at"] + timedelta(
                    minutes=int(attempt["time_limit_minutes"]),
                    seconds=settings.TIME_LIMIT_GRACE_SECONDS,
                )
                if datetime.now(UTC) > deadline:
                    raise ValueError(
                        "TIME_LIMIT_EXCEEDED: El tiempo límite de la evaluación ha concluido."
                    )

            activity_id = attempt["activity_id"]
            course_id = attempt["course_id"]
            attempt_number = attempt["attempt_number"]
            feedback_policy = FeedbackPolicy(attempt["feedback_policy"])

            # 3. Validate question is part of this activity
            aq_row = await conn.fetchrow(
                """
                SELECT aq.order_index, q.knowledge_component_id, q.explanation
                FROM activity_questions aq
                JOIN questions q ON q.id = aq.question_id
                WHERE aq.activity_id = $1 AND aq.question_id = $2;
                """,
                activity_id,
                payload.question_id,
            )
            if not aq_row:
                raise ValueError(f"Question {payload.question_id} is not part of activity {activity_id}.")

            kc_id = aq_row["knowledge_component_id"]
            explanation = aq_row["explanation"]
            q_order = aq_row["order_index"]

            # 4. Validate selected_option_id belongs to question and fetch canonical correctness
            opt_row = await conn.fetchrow(
                """
                SELECT id, is_correct
                FROM question_options
                WHERE id = $1 AND question_id = $2;
                """,
                payload.selected_option_id,
                payload.question_id,
            )
            if not opt_row:
                raise ValueError(f"Option {payload.selected_option_id} is not a valid option for question {payload.question_id}.")

            is_correct = bool(opt_row["is_correct"])

            # 5. Insert into immutable answer_events table (Append-Only)
            response_ms = max(1, int(payload.response_time_seconds * 1000))

            # Compute next chronological sequence number in this attempt
            seq_val = await conn.fetchval(
                "SELECT COALESCE(MAX(question_sequence), 0) + 1 FROM answer_events WHERE attempt_id = $1;",
                attempt_id,
            )

            try:
                async with conn.transaction():
                    event_row = await conn.fetchrow(
                        """
                        INSERT INTO answer_events (
                            tenant_id, attempt_id, student_id, question_id,
                            knowledge_component_id, selected_option_id, is_correct,
                            attempt_number, response_time_seconds, response_time_ms,
                            idempotency_key, activity_id, course_id, question_sequence,
                            event_timestamp
                        ) VALUES (
                            $1, $2, $3, $4,
                            $5, $6, $7,
                            $8, $9, $10,
                            $11, $12, $13, $14,
                            now()
                        )
                        RETURNING id;
                        """,
                        tenant_id,
                        attempt_id,
                        student_id,
                        payload.question_id,
                        kc_id,
                        payload.selected_option_id,
                        is_correct,
                        attempt_number,
                        payload.response_time_seconds,
                        response_ms,
                        effective_key,
                        activity_id,
                        course_id,
                        seq_val,
                    )
                event_id = event_row["id"]
            except asyncpg.UniqueViolationError:
                existing = await conn.fetchrow(
                    "SELECT id, is_correct FROM answer_events WHERE idempotency_key = $1;",
                    effective_key,
                )
                if existing:
                    event_id = existing["id"]
                    is_correct = bool(existing["is_correct"])
                else:
                    raise


            # 6. Check feedback policy
            revealed_is_correct: bool | None = None
            feedback_obj: AnswerFeedback | None = None

            if feedback_policy == FeedbackPolicy.IMMEDIATE_WITH_EXPLANATION:
                revealed_is_correct = is_correct
                feedback_obj = AnswerFeedback(
                    title="¡Respuesta correcta!" if is_correct else "Respuesta incorrecta",
                    explanation=explanation,
                )

            # Next question index
            next_index = q_order + 1

            return SubmitAnswerResponse(
                event_id=event_id,
                attempt_id=attempt_id,
                question_id=payload.question_id,
                is_correct=revealed_is_correct,
                feedback=feedback_obj,
                attempt_completed=False,
                next_question_index=next_index,
            )

    async def submit_attempt(
        self,
        tenant_id: UUID,
        student_id: UUID,
        attempt_id: UUID,
    ) -> SubmitAttemptResponse:
        """Finalize the attempt (Phase A commit), evaluate score, and seal the session."""
        async with self.pool.acquire() as conn, conn.transaction():
            # 1. Fetch attempt and lock row with FOR UPDATE
            attempt = await conn.fetchrow(
                """
                SELECT qa.id, qa.activity_id, qa.status::text, qa.score, qa.total_questions,
                       qa.correct_answers, qa.started_at, qa.completed_at, qa.origin::text AS origin,
                       qa.recommendation_id, qa.adaptation_status::text AS adaptation_status,
                       qa.adaptation_error_code, qa.adaptation_updated_at,
                       qa.criterion_met, qa.cumulative_relearning_seconds,
                       a.activity_type::text AS activity_type,
                       a.max_attempts,
                       a.mastery_criterion_percent
                FROM quiz_attempts qa
                JOIN activities a ON a.id = qa.activity_id
                WHERE qa.id = $1 AND qa.student_id = $2 AND qa.tenant_id = $3
                FOR UPDATE OF qa;
                """,
                attempt_id,
                student_id,
                tenant_id,
            )
            if not attempt:
                raise KeyError(f"Attempt {attempt_id} not found or not owned by student.")

            activity_type_str = str(attempt["activity_type"])
            activity_type_enum = ActivityType(activity_type_str)

            # If already completed, return idempotent response
            if attempt["status"] == "completed":
                dur = None
                if attempt["started_at"] and attempt["completed_at"]:
                    dur = max(0, int((attempt["completed_at"] - attempt["started_at"]).total_seconds()))
                eval_sum = AttemptEvaluationSummary(
                    score=float(attempt["score"] or 0.0),
                    correct_answers=attempt["correct_answers"] or 0,
                    total_questions=attempt["total_questions"] or 0,
                    duration_seconds=dur,
                    completed_at=attempt["completed_at"] or datetime.now(UTC),
                )
                adapt_proc = None
                if attempt["adaptation_status"]:
                    adapt_proc = AdaptationProcessSummary(
                        status=attempt["adaptation_status"],
                        recoverable=attempt["adaptation_status"] in ("pending", "failed"),
                        error_code=attempt["adaptation_error_code"],
                        updated_at=attempt["adaptation_updated_at"],
                    )
                relearning_summary_idem: RelearningStatusSummary | None = None
                if activity_type_enum == ActivityType.RELEARNING:
                    crit = float(
                        attempt["mastery_criterion_percent"]
                        if attempt["mastery_criterion_percent"] is not None
                        else settings.DEFAULT_RELEARNING_MASTERY_PERCENT
                    )
                    attempts_used_val = await conn.fetchval(
                        """
                        SELECT COUNT(*)::int FROM quiz_attempts
                        WHERE activity_id = $1 AND student_id = $2 AND status = 'completed';
                        """,
                        attempt["activity_id"],
                        student_id,
                    ) or 0
                    met_val = bool(attempt["criterion_met"])
                    max_att_val = int(attempt["max_attempts"] or 1)
                    relearning_summary_idem = RelearningStatusSummary(
                        is_relearning=True,
                        mastery_criterion_percent=crit,
                        criterion_met=met_val,
                        attempts_used=int(attempts_used_val),
                        max_attempts=max_att_val,
                        cumulative_seconds=int(attempt["cumulative_relearning_seconds"] or (dur or 0)),
                        can_retry=(not met_val) and (int(attempts_used_val) < max_att_val),
                    )
                return SubmitAttemptResponse(
                    attempt_id=attempt["id"],
                    activity_id=attempt["activity_id"],
                    activity_type=activity_type_enum,
                    status=AttemptStatus.COMPLETED,
                    score=float(attempt["score"] or 0.0),
                    total_questions=attempt["total_questions"] or 0,
                    correct_answers=attempt["correct_answers"] or 0,
                    completed_at=attempt["completed_at"] or datetime.now(UTC),
                    evaluation=eval_sum,
                    recommendation_transition=None,
                    adaptation=adapt_proc,
                    relearning_status=relearning_summary_idem,
                )

            activity_id = attempt["activity_id"]

            # 2. Fetch all questions in the activity
            act_questions = await conn.fetch(
                "SELECT question_id FROM activity_questions WHERE activity_id = $1 ORDER BY order_index ASC;",
                activity_id,
            )
            total_q = len(act_questions)
            if total_q == 0:
                total_q = 1  # prevent div by zero

            # 3. For each question, get the latest answer_event in this attempt
            answered_rows = await conn.fetch(
                """
                SELECT DISTINCT ON (question_id) question_id, is_correct
                FROM answer_events
                WHERE attempt_id = $1
                ORDER BY question_id, event_timestamp DESC, question_sequence DESC;
                """,
                attempt_id,
            )
            correct_count = sum(1 for r in answered_rows if r["is_correct"] is True)

            # Score on scale 0.0 - 100.0
            score = round((correct_count / total_q) * 100.0, 2)

            # 4. Seal attempt, evaluate relearning criterion (HE3), and gate Phase B adaptation
            completed_at = datetime.now(UTC)
            dur_secs = None
            if attempt["started_at"]:
                dur_secs = max(0, int((completed_at - attempt["started_at"]).total_seconds()))

            criterion_met_val: bool | None = None
            cumulative_relearning_secs: int | None = None
            relearning_summary: RelearningStatusSummary | None = None

            if activity_type_enum == ActivityType.RELEARNING:
                crit = float(
                    attempt["mastery_criterion_percent"]
                    if attempt["mastery_criterion_percent"] is not None
                    else settings.DEFAULT_RELEARNING_MASTERY_PERCENT
                )
                criterion_met_val = score >= crit
                prev_row = await conn.fetchrow(
                    """
                    SELECT
                        COUNT(*)::int AS prev_count,
                        COALESCE(SUM(GREATEST(0, EXTRACT(EPOCH FROM (completed_at - started_at)))), 0)::int AS prev_seconds
                    FROM quiz_attempts
                    WHERE activity_id = $1
                      AND student_id = $2
                      AND status = 'completed'
                      AND id <> $3;
                    """,
                    activity_id,
                    student_id,
                    attempt_id,
                )
                prev_count = int(prev_row["prev_count"]) if prev_row else 0
                prev_seconds = int(prev_row["prev_seconds"]) if prev_row else 0
                cumulative_relearning_secs = prev_seconds + (dur_secs or 0)
                attempts_used = prev_count + 1
                max_att = int(attempt["max_attempts"] or 1)
                relearning_summary = RelearningStatusSummary(
                    is_relearning=True,
                    mastery_criterion_percent=crit,
                    criterion_met=criterion_met_val,
                    attempts_used=attempts_used,
                    max_attempts=max_att,
                    cumulative_seconds=cumulative_relearning_secs,
                    can_retry=(not criterion_met_val) and (attempts_used < max_att),
                )

            guard = await fetch_student_study_guard(conn, tenant_id, student_id, now=completed_at)
            should_trigger_adaptation = (
                guard.adaptation_allowed
                and activity_type_str not in NON_ADAPTIVE_ACTIVITY_TYPES
            )
            next_adapt_status = "pending" if should_trigger_adaptation else "not_applicable"

            await conn.execute(
                """
                UPDATE quiz_attempts
                SET status = 'completed'::attempt_status_enum,
                    completed_at = $1,
                    submitted_at = $1,
                    score = $2,
                    total_questions = $3,
                    correct_answers = $4,
                    adaptation_status = $5::adaptation_status_enum,
                    criterion_met = $6,
                    cumulative_relearning_seconds = $7
                WHERE id = $8;
                """,
                completed_at,
                score,
                total_q,
                correct_count,
                next_adapt_status,
                criterion_met_val,
                cumulative_relearning_secs,
                attempt_id,
            )

            # Recommendation transition in Phase A
            rec_trans: RecommendationTransitionSummary | None = None
            if attempt["recommendation_id"]:
                rec_row = await conn.fetchrow(
                    """
                    SELECT id, status::text AS status
                    FROM recommendations
                    WHERE id = $1
                    FOR UPDATE;
                    """,
                    attempt["recommendation_id"],
                )
                if rec_row and rec_row["status"] == "in_progress":
                    await conn.execute(
                        """
                        UPDATE recommendations
                        SET status = 'completed'::recommendation_status_enum,
                            completed_at = $1
                        WHERE id = $2;
                        """,
                        completed_at,
                        attempt["recommendation_id"],
                    )
                    rec_trans = RecommendationTransitionSummary(
                        recommendation_id=attempt["recommendation_id"],
                        previous_status="in_progress",
                        current_status="completed",
                    )

            eval_summary = AttemptEvaluationSummary(
                score=score,
                correct_answers=correct_count,
                total_questions=total_q,
                duration_seconds=dur_secs,
                completed_at=completed_at,
            )

            return SubmitAttemptResponse(
                attempt_id=attempt_id,
                activity_id=activity_id,
                activity_type=activity_type_enum,
                status=AttemptStatus.COMPLETED,
                score=score,
                total_questions=total_q,
                correct_answers=correct_count,
                completed_at=completed_at,
                evaluation=eval_summary,
                recommendation_transition=rec_trans,
                adaptation=AdaptationProcessSummary(
                    status=next_adapt_status,
                    recoverable=should_trigger_adaptation,
                ),
                relearning_status=relearning_summary,
            )

    async def get_attempt_results(
        self,
        tenant_id: UUID,
        user_id: UUID,
        role: str,
        attempt_id: UUID,
    ) -> AttemptResultsResponse:
        """Retrieve complete results, question feedback review, and Knowledge Component breakdown."""
        async with self.pool.acquire() as conn:
            # Fetch attempt
            attempt = await conn.fetchrow(
                """
                SELECT qa.id, qa.activity_id, qa.student_id, qa.started_at,
                       qa.completed_at, qa.score, qa.total_questions,
                       qa.correct_answers, qa.status::text,
                       qa.criterion_met, qa.cumulative_relearning_seconds,
                       a.title AS activity_title, a.activity_type::text AS activity_type,
                       a.max_attempts, a.mastery_criterion_percent,
                       c.name AS course_name,
                       p.full_name AS student_name,
                       a.feedback_policy::text, a.available_until,
                       s.teacher_id AS section_teacher_id
                FROM quiz_attempts qa
                JOIN activities a ON a.id = qa.activity_id
                JOIN courses c ON c.id = a.course_id
                JOIN profiles p ON p.id = qa.student_id
                JOIN enrollments e ON e.id = qa.enrollment_id
                JOIN sections s ON s.id = e.section_id
                WHERE qa.id = $1 AND qa.tenant_id = $2;
                """,
                attempt_id,
                tenant_id,
            )
            if not attempt:
                raise KeyError(f"Attempt {attempt_id} not found.")

            # Access check: student can only view own completed attempt; teacher only assigned section
            if role == "student":
                if str(attempt["student_id"]) != str(user_id):
                    raise PermissionError("Access forbidden to attempt results.")
                if attempt["status"] != "completed":
                    raise PermissionError("Cannot view results of an in-progress attempt. Finalize the attempt first.")
            elif role == "teacher" and str(attempt["section_teacher_id"]) != str(user_id):
                raise PermissionError("Teacher is not authorized to view results from this section.")

            # Check feedback policy for solutions visibility
            can_reveal_solutions = True
            if role == "student":
                policy = FeedbackPolicy(attempt["feedback_policy"])
                if policy == FeedbackPolicy.AFTER_DEADLINE and attempt["available_until"]:
                    now = datetime.now(UTC)
                    if now < attempt["available_until"]:
                        can_reveal_solutions = False

            # Fetch questions with answers
            q_rows = await conn.fetch(
                """
                SELECT aq.order_index, q.id AS question_id, q.question_text,
                       q.explanation, q.knowledge_component_id, kc.name AS kc_name,
                       (
                           SELECT ae.selected_option_id FROM answer_events ae
                           WHERE ae.attempt_id = $1 AND ae.question_id = q.id
                           ORDER BY ae.event_timestamp DESC, ae.question_sequence DESC LIMIT 1
                       ) AS selected_option_id,
                       (
                           SELECT ae.is_correct FROM answer_events ae
                           WHERE ae.attempt_id = $1 AND ae.question_id = q.id
                           ORDER BY ae.event_timestamp DESC, ae.question_sequence DESC LIMIT 1
                       ) AS is_correct,
                       (
                           SELECT qo.id FROM question_options qo
                           WHERE qo.question_id = q.id AND qo.is_correct = true
                           LIMIT 1
                       ) AS correct_option_id,
                       (
                           SELECT qo.option_text FROM question_options qo
                           WHERE qo.question_id = q.id AND qo.is_correct = true
                           LIMIT 1
                       ) AS correct_option_text
                FROM activity_questions aq
                JOIN questions q ON q.id = aq.question_id
                JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
                WHERE aq.activity_id = $2
                ORDER BY aq.order_index ASC;
                """,
                attempt_id,
                attempt["activity_id"],
            )

            questions: list[AttemptQuestionReview] = []
            kc_counts: dict[str, dict[str, Any]] = {}

            for qr in q_rows:
                sel_opt_id = qr["selected_option_id"]
                sel_opt_text = "No respondida"
                if sel_opt_id:
                    sel_text_row = await conn.fetchval(
                        "SELECT option_text FROM question_options WHERE id = $1;",
                        sel_opt_id,
                    )
                    if sel_text_row:
                        sel_opt_text = sel_text_row

                is_corr = bool(qr["is_correct"]) if qr["is_correct"] is not None else False

                kc_id_str = str(qr["knowledge_component_id"])
                if kc_id_str not in kc_counts:
                    kc_counts[kc_id_str] = {
                        "kc_id": qr["knowledge_component_id"],
                        "kc_name": qr["kc_name"],
                        "total": 0,
                        "correct": 0,
                    }
                kc_counts[kc_id_str]["total"] += 1
                if is_corr:
                    kc_counts[kc_id_str]["correct"] += 1

                correct_opt_id = qr["correct_option_id"] if can_reveal_solutions else None
                correct_opt_text = qr["correct_option_text"] if can_reveal_solutions else None
                explanation = qr["explanation"] if can_reveal_solutions else "La retroalimentación y respuestas correctas estarán disponibles una vez concluido el plazo de entrega."

                questions.append(
                    AttemptQuestionReview(
                        question_id=qr["question_id"],
                        question_text=qr["question_text"],
                        knowledge_component_id=qr["knowledge_component_id"],
                        knowledge_component_name=qr["kc_name"],
                        selected_option_id=sel_opt_id,
                        selected_option_text=sel_opt_text,
                        is_correct=is_corr,
                        correct_option_id=correct_opt_id,
                        correct_option_text=correct_opt_text,
                        explanation=explanation,
                    )
                )

            kc_summaries = [
                KCResultSummary(
                    knowledge_component_id=kc["kc_id"],
                    knowledge_component_name=kc["kc_name"],
                    total_questions=kc["total"],
                    correct_answers=kc["correct"],
                    mastery_rate=round((kc["correct"] / kc["total"]) * 100.0, 1) if kc["total"] > 0 else 0.0,
                )
                for kc in kc_counts.values()
            ]

            act_type_enum = ActivityType(attempt["activity_type"])
            relearning_status_res: RelearningStatusSummary | None = None
            if act_type_enum == ActivityType.RELEARNING:
                crit = float(
                    attempt["mastery_criterion_percent"]
                    if attempt["mastery_criterion_percent"] is not None
                    else settings.DEFAULT_RELEARNING_MASTERY_PERCENT
                )
                att_stats = await conn.fetchrow(
                    """
                    SELECT
                        COUNT(*)::int AS completed_count,
                        COALESCE(BOOL_OR(criterion_met), false) AS any_met,
                        COALESCE(SUM(GREATEST(0, EXTRACT(EPOCH FROM (completed_at - started_at)))), 0)::int AS total_seconds
                    FROM quiz_attempts
                    WHERE activity_id = $1 AND student_id = $2 AND status = 'completed';
                    """,
                    attempt["activity_id"],
                    attempt["student_id"],
                )
                completed_count = int(att_stats["completed_count"]) if att_stats else 1
                any_met = bool(att_stats["any_met"]) if att_stats else bool(attempt["criterion_met"])
                total_secs = (
                    int(attempt["cumulative_relearning_seconds"])
                    if attempt["cumulative_relearning_seconds"] is not None
                    else int(att_stats["total_seconds"] if att_stats else 0)
                )
                max_att = int(attempt["max_attempts"] or 1)
                relearning_status_res = RelearningStatusSummary(
                    is_relearning=True,
                    mastery_criterion_percent=crit,
                    criterion_met=bool(attempt["criterion_met"]) if attempt["criterion_met"] is not None else (float(attempt["score"] or 0.0) >= crit),
                    attempts_used=completed_count,
                    max_attempts=max_att,
                    cumulative_seconds=total_secs,
                    can_retry=(not any_met) and (completed_count < max_att),
                )

            return AttemptResultsResponse(
                attempt_id=attempt["id"],
                activity_id=attempt["activity_id"],
                activity_title=attempt["activity_title"],
                activity_type=act_type_enum,
                course_name=attempt["course_name"],
                student_id=attempt["student_id"],
                student_name=attempt["student_name"],
                started_at=attempt["started_at"],
                completed_at=attempt["completed_at"],
                score=float(attempt["score"] or 0.0),
                total_questions=attempt["total_questions"] or len(questions),
                correct_answers=attempt["correct_answers"] or sum(1 for q in questions if q.is_correct),
                questions=questions,
                kc_summaries=kc_summaries,
                relearning_status=relearning_status_res,
            )

    async def _fetch_student_analytics(
        self,
        tenant_id: UUID,
        student_id: UUID,
        conn: asyncpg.Connection | None = None,
        *,
        total_concepts_count: int | None = None,
        completed_activities_count: int | None = None,
    ) -> StudentAnalyticsSummary:
        """Fetch aggregate student analytics in a single database round-trip (shared across dashboard and progress views)."""
        async with self._connection_scope(conn) as active_conn:
            tot_kcs = total_concepts_count
            comp_acts_tot = completed_activities_count

            # If course-scoped metrics are precomputed (as in get_student_dashboard),
            # we run a single consolidated CTE query for answers, exposures, and consolidated/reviewed KCs.
            if tot_kcs is not None and comp_acts_tot is not None:
                row = await active_conn.fetchrow(
                    """
                    WITH ans AS (
                        SELECT
                            COUNT(id)::int AS total_ans,
                            COUNT(id) FILTER (WHERE is_correct = true)::int AS correct_ans
                        FROM answer_events
                        WHERE student_id = $1 AND tenant_id = $2
                    ),
                    exp AS (
                        SELECT COALESCE(SUM(duration_seconds), 0.0)::float AS exp_duration
                        FROM content_exposure_events
                        WHERE student_id = $1 AND tenant_id = $2
                          AND event_timestamp >= now() - interval '7 days'
                    ),
                    cons AS (
                        SELECT COUNT(*)::int AS cons_count FROM (
                            SELECT knowledge_component_id
                            FROM answer_events
                            WHERE student_id = $1 AND tenant_id = $2
                            GROUP BY knowledge_component_id
                            HAVING (COUNT(id) FILTER (WHERE is_correct = true)::float / COUNT(id)::float) >= 0.80
                        ) sub
                    ),
                    rev AS (
                        SELECT COUNT(DISTINCT kc_id)::int AS rev_count FROM (
                            SELECT knowledge_component_id AS kc_id
                            FROM content_exposure_events
                            WHERE student_id = $1 AND tenant_id = $2 AND event_timestamp >= now() - interval '7 days'
                            UNION
                            SELECT knowledge_component_id AS kc_id
                            FROM answer_events
                            WHERE student_id = $1 AND tenant_id = $2 AND event_timestamp >= now() - interval '7 days'
                        ) u_kc
                    )
                    SELECT
                        ans.total_ans,
                        ans.correct_ans,
                        exp.exp_duration,
                        cons.cons_count,
                        rev.rev_count
                    FROM ans, exp, cons, rev;
                    """,
                    student_id,
                    tenant_id,
                )
            else:
                # When called standalone (as in get_student_progress), also resolve course-scoped
                # aggregates in the same single CTE query without loading full course/unit structures.
                row = await active_conn.fetchrow(
                    """
                    WITH ans AS (
                        SELECT
                            COUNT(id)::int AS total_ans,
                            COUNT(id) FILTER (WHERE is_correct = true)::int AS correct_ans
                        FROM answer_events
                        WHERE student_id = $1 AND tenant_id = $2
                    ),
                    exp AS (
                        SELECT COALESCE(SUM(duration_seconds), 0.0)::float AS exp_duration
                        FROM content_exposure_events
                        WHERE student_id = $1 AND tenant_id = $2
                          AND event_timestamp >= now() - interval '7 days'
                    ),
                    cons AS (
                        SELECT COUNT(*)::int AS cons_count FROM (
                            SELECT knowledge_component_id
                            FROM answer_events
                            WHERE student_id = $1 AND tenant_id = $2
                            GROUP BY knowledge_component_id
                            HAVING (COUNT(id) FILTER (WHERE is_correct = true)::float / COUNT(id)::float) >= 0.80
                        ) sub
                    ),
                    rev AS (
                        SELECT COUNT(DISTINCT kc_id)::int AS rev_count FROM (
                            SELECT knowledge_component_id AS kc_id
                            FROM content_exposure_events
                            WHERE student_id = $1 AND tenant_id = $2 AND event_timestamp >= now() - interval '7 days'
                            UNION
                            SELECT knowledge_component_id AS kc_id
                            FROM answer_events
                            WHERE student_id = $1 AND tenant_id = $2 AND event_timestamp >= now() - interval '7 days'
                        ) u_kc
                    ),
                    course_s AS (
                        SELECT
                            COALESCE(SUM(sub.kcs_count), 0)::int AS total_kcs,
                            COALESCE(SUM(sub.completed_acts), 0)::int AS completed_acts
                        FROM (
                            SELECT
                                (
                                    SELECT COUNT(kc.id)::int
                                    FROM knowledge_components kc
                                    JOIN units u ON kc.unit_id = u.id
                                    WHERE u.course_id = c.id
                                ) AS kcs_count,
                                (
                                    SELECT COUNT(DISTINCT qa.activity_id)::int
                                    FROM quiz_attempts qa
                                    JOIN activities a ON qa.activity_id = a.id
                                    JOIN enrollments e2 ON qa.enrollment_id = e2.id
                                    WHERE e2.student_id = $1 AND qa.status = 'completed' AND a.course_id = c.id
                                ) AS completed_acts
                            FROM enrollments e
                            JOIN sections s ON s.id = e.section_id
                            JOIN courses c ON c.id = s.course_id
                            WHERE e.student_id = $1 AND e.tenant_id = $2 AND c.is_active = true
                        ) sub
                    )
                    SELECT
                        ans.total_ans,
                        ans.correct_ans,
                        exp.exp_duration,
                        cons.cons_count,
                        rev.rev_count,
                        course_s.total_kcs,
                        course_s.completed_acts
                    FROM ans, exp, cons, rev, course_s;
                    """,
                    student_id,
                    tenant_id,
                )
                if tot_kcs is None and row:
                    tot_kcs = row["total_kcs"]
                if comp_acts_tot is None and row:
                    comp_acts_tot = row["completed_acts"]

            tot_ans = row["total_ans"] if row else 0
            cor_ans = row["correct_ans"] if row else 0
            obs_acc = round((cor_ans / tot_ans) * 100.0, 1) if tot_ans > 0 else 0.0
            weekly_mins = int((row["exp_duration"] if row else 0.0) // 60)
            cons_kcs_count = row["cons_count"] if row else 0
            rev_kcs_count = row["rev_count"] if row else 0
            tot_kcs = tot_kcs or 0
            comp_acts_tot = comp_acts_tot or 0

            return StudentAnalyticsSummary(
                weekly_learning_minutes=weekly_mins,
                completed_activities_count=comp_acts_tot,
                total_answers=tot_ans,
                observed_accuracy_percentage=obs_acc,
                reviewed_concepts_count=rev_kcs_count,
                consolidated_concepts_count=cons_kcs_count,
                total_concepts_count=tot_kcs,
            )

    async def get_student_dashboard(
        self,
        tenant_id: UUID,
        student_id: UUID,
        conn: asyncpg.Connection | None = None,
    ) -> StudentDashboardResponse:
        """Fetch unified student dashboard payload with enrolled courses, analytics, recommendations, and recent activities."""
        async with self._connection_scope(conn) as active_conn:
            # 1. Student profile
            prof = await active_conn.fetchrow(
                "SELECT full_name, student_code FROM profiles WHERE id = $1 AND tenant_id = $2",
                student_id,
                tenant_id,
            )
            s_name = prof["full_name"] if prof else "Estudiante"
            s_code = prof["student_code"] if prof else None

            # 2. Enrolled courses with enriched metrics
            c_rows = await active_conn.fetch(
                """
                SELECT
                    c.id AS course_id, c.code AS course_code, c.name AS course_name, c.description,
                    s.id AS section_id, s.name AS section_name,
                    s.study_condition::text AS study_condition,
                    (SELECT COUNT(*)::int FROM units WHERE course_id = c.id) AS units_count,
                    (
                        SELECT COUNT(kc.id)::int
                        FROM knowledge_components kc
                        JOIN units u ON kc.unit_id = u.id
                        WHERE u.course_id = c.id
                    ) AS kcs_count,
                    (
                        SELECT COUNT(DISTINCT a.id)::int
                        FROM activities a
                        WHERE a.course_id = c.id AND a.status = 'published'
                    ) AS active_acts,
                    (
                        SELECT COUNT(DISTINCT qa.activity_id)::int
                        FROM quiz_attempts qa
                        JOIN activities a ON qa.activity_id = a.id
                        JOIN enrollments e2 ON qa.enrollment_id = e2.id
                        WHERE e2.student_id = $2 AND qa.status = 'completed' AND a.course_id = c.id
                    ) AS completed_acts
                FROM enrollments e
                JOIN sections s ON s.id = e.section_id
                JOIN courses c ON c.id = s.course_id
                WHERE e.tenant_id = $1 AND e.student_id = $2 AND c.is_active = true
                ORDER BY c.name ASC
                """,
                tenant_id,
                student_id,
            )

            enrolled_courses: list[StudentCourseCard] = []
            for r in c_rows:
                tot_acts = r["active_acts"] or 0
                comp_acts = r["completed_acts"] or 0
                pct = round((comp_acts / tot_acts) * 100.0, 1) if tot_acts > 0 else 0.0
                enrolled_courses.append(
                    StudentCourseCard(
                        course_id=r["course_id"],
                        course_code=r["course_code"],
                        course_name=r["course_name"],
                        description=r["description"],
                        section_id=r["section_id"],
                        section_name=r["section_name"],
                        study_condition=StudyConditionEnum(r["study_condition"]),
                        units_count=r["units_count"] or 0,
                        kcs_count=r["kcs_count"] or 0,
                        active_activities_count=tot_acts,
                        completed_activities_count=comp_acts,
                        progress_percentage=pct,
                    )
                )

            tot_kcs = sum(c.kcs_count for c in enrolled_courses)
            comp_acts_tot = sum(c.completed_activities_count for c in enrolled_courses)

            # 3. Objective Analytics (reusing active_conn and helper)
            analytics = await self._fetch_student_analytics(
                tenant_id=tenant_id,
                student_id=student_id,
                conn=active_conn,
                total_concepts_count=tot_kcs,
                completed_activities_count=comp_acts_tot,
            )

            # 4. Learning Plan & Recommendations (snapshot with precedence)
            plan_rows = await active_conn.fetch(
                """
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
                  AND r.status IN ('in_progress', 'pending', 'delivered')
                  AND (r.expires_at IS NULL OR r.expires_at > now())
                ORDER BY CASE WHEN r.status = 'in_progress' THEN 0 WHEN r.status IN ('pending', 'delivered') THEN 1 ELSE 2 END, r.created_at DESC;
                """,
                student_id,
                tenant_id,
            )

            learning_plan: list[RecommendationItemResponse] = []
            for idx, r in enumerate(plan_rows):
                r_status = r["status"]
                req_quiz = bool(r["requires_quiz"])
                linked_act = r["linked_activity_id"]

                if not req_quiz and linked_act is None and r_status in ("pending", "delivered"):
                    req_quiz, linked_act = await resolve_canonical_quiz_activity(
                        conn=active_conn,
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

                learning_plan.append(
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
                        policy_version=r["policy_version"] or "1.0.0",
                        model_version=r["model_version"],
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

            upcoming_reviews = [
                UpcomingReviewItem(
                    recommendation_id=item.id,
                    knowledge_component_id=item.knowledge_component_id,
                    knowledge_component_name=item.knowledge_component_name,
                    course_name=item.course_name or "General",
                    scheduled_for=item.scheduled_for,
                    estimated_minutes=max(2, item.microcontent.estimated_duration_seconds // 60),
                    is_urgent=item.retention_band == "suggested_reinforcement",
                    priority_label="Refuerzo sugerido" if item.retention_band == "suggested_reinforcement" else "Recomendado",
                )
                for item in learning_plan[:5]
            ]

            # 5. Recent activities
            recent_acts = await self.list_student_activities(
                tenant_id=tenant_id,
                student_id=student_id,
                conn=active_conn,
            )

            # 6. Pending adaptation attempt ID (oldest recoverable)
            pending_adapt_attempt_id = await active_conn.fetchval(
                """
                SELECT id FROM quiz_attempts
                WHERE student_id = $1 AND tenant_id = $2 AND status = 'completed'
                  AND adaptation_status IN ('pending', 'failed')
                ORDER BY completed_at ASC, id ASC
                LIMIT 1;
                """,
                student_id,
                tenant_id,
            )

            # 7. Summary metrics
            avail_micro_count = await active_conn.fetchval(
                """
                SELECT COUNT(DISTINCT m.id)::int
                FROM microcontents m
                JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                JOIN units u ON kc.unit_id = u.id
                JOIN courses c ON u.course_id = c.id
                JOIN sections s ON s.course_id = c.id
                JOIN enrollments e ON e.section_id = s.id AND e.student_id = $1
                WHERE m.tenant_id = $2 AND m.is_published = true;
                """,
                student_id,
                tenant_id,
            ) or 0
            pending_acts_count = sum(1 for a in recent_acts if a.can_attempt)
            pending_revs_count = sum(1 for item in learning_plan if item.status in (RecommendationStatusEnum.PENDING, RecommendationStatusEnum.DELIVERED))
            in_prog_revs_count = sum(1 for item in learning_plan if item.status == RecommendationStatusEnum.IN_PROGRESS)

            summary_dict = {
                "available_microcontents": avail_micro_count,
                "pending_activities": pending_acts_count,
                "completed_quizzes": analytics.completed_activities_count,
                "pending_reviews": pending_revs_count,
                "in_progress_reviews": in_prog_revs_count,
            }

            # 8. Last activity telemetry
            last_exp = await active_conn.fetchrow(
                """
                SELECT m.id, m.title, kc.name AS kc_name, cee.event_timestamp
                FROM content_exposure_events cee
                JOIN microcontents m ON m.id = cee.microcontent_id
                JOIN knowledge_components kc ON kc.id = cee.knowledge_component_id
                WHERE cee.student_id = $1 AND cee.tenant_id = $2
                ORDER BY cee.event_timestamp DESC
                LIMIT 1;
                """,
                student_id,
                tenant_id,
            )
            last_att = await active_conn.fetchrow(
                """
                SELECT qa.id, a.id AS activity_id, a.title AS activity_title,
                       qa.score, qa.completed_at, qa.adaptation_status::text AS adaptation_status
                FROM quiz_attempts qa
                JOIN activities a ON a.id = qa.activity_id
                WHERE qa.student_id = $1 AND qa.tenant_id = $2 AND qa.status = 'completed'
                ORDER BY qa.completed_at DESC NULLS LAST
                LIMIT 1;
                """,
                student_id,
                tenant_id,
            )
            last_act_dict = {
                "last_microcontent": {
                    "id": str(last_exp["id"]),
                    "title": last_exp["title"],
                    "knowledge_component_name": last_exp["kc_name"],
                    "studied_at": last_exp["event_timestamp"].isoformat() if last_exp["event_timestamp"] else None,
                } if last_exp else None,
                "last_quiz_attempt": {
                    "attempt_id": str(last_att["id"]),
                    "activity_id": str(last_att["activity_id"]),
                    "activity_title": last_att["activity_title"],
                    "score": float(last_att["score"] or 0.0),
                    "completed_at": last_att["completed_at"].isoformat() if last_att["completed_at"] else None,
                    "adaptation_status": last_att["adaptation_status"],
                } if last_att else None,
            }

            # 9. Study-arm / quarantine check + Plan State Precedence (R3 Section 3.1)
            guard = await fetch_student_study_guard(active_conn, tenant_id, student_id)
            cold_start_ctx = ColdStartContext()
            next_rev_available_at = None

            if not guard.is_experimental:
                learning_plan = []
                upcoming_reviews = []
                pending_adapt_attempt_id = None
                pending_revs_count = 0
                in_prog_revs_count = 0
                summary_dict["pending_reviews"] = 0
                summary_dict["in_progress_reviews"] = 0
                plan_state = PlanStateEnum.CONTROL_GROUP_STANDARD
            elif guard.quarantine_active:
                learning_plan = []
                upcoming_reviews = []
                pending_adapt_attempt_id = None
                pending_revs_count = 0
                in_prog_revs_count = 0
                summary_dict["pending_reviews"] = 0
                summary_dict["in_progress_reviews"] = 0
                plan_state = PlanStateEnum.QUARANTINE_ACTIVE
            elif in_prog_revs_count > 0:
                plan_state = PlanStateEnum.ACTIVE_IN_PROGRESS
            elif pending_revs_count > 0:
                plan_state = PlanStateEnum.ACTIVE_RECOMMENDATIONS
            elif analytics.total_answers > 0:
                # Check active cooldown
                cd_row = await active_conn.fetchrow(
                    """
                    SELECT MIN(r.cooldown_until) AS next_cd, COUNT(*)::int AS cd_count
                    FROM recommendations r
                    WHERE r.student_id = $1 AND r.tenant_id = $2 AND r.cooldown_until > now();
                    """,
                    student_id,
                    tenant_id,
                )
                if cd_row and cd_row["cd_count"] > 0:
                    plan_state = PlanStateEnum.COOLDOWN_ALL_ACTIVE
                    next_rev_available_at = cd_row["next_cd"]
                else:
                    plan_state = PlanStateEnum.ALL_UP_TO_DATE
            else:
                # Cold start without history: check diagnostic
                diag_row = await active_conn.fetchrow(
                    """
                    SELECT a.id, a.title
                    FROM activities a
                    JOIN activity_sections acts ON acts.activity_id = a.id
                    JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $1
                    WHERE a.tenant_id = $2 AND a.activity_type = 'diagnostic'
                      AND a.status = 'published' AND a.is_active = true
                      AND NOT EXISTS (
                          SELECT 1 FROM quiz_attempts qa
                          WHERE qa.activity_id = a.id AND qa.student_id = $1 AND qa.status = 'completed'
                      )
                    ORDER BY a.created_at ASC
                    LIMIT 1;
                    """,
                    student_id,
                    tenant_id,
                )
                if diag_row:
                    plan_state = PlanStateEnum.COLD_START_DIAGNOSTIC
                    cold_start_ctx.diagnostic_activity_id = diag_row["id"]
                    cold_start_ctx.diagnostic_title = diag_row["title"]
                else:
                    # Check teacher assigned path (exclude research instruments & out-of-window activities)
                    teach_row = await active_conn.fetchrow(
                        """
                        SELECT a.id, a.title, a.course_id
                        FROM activities a
                        JOIN activity_sections acts ON acts.activity_id = a.id
                        JOIN enrollments e ON e.section_id = acts.section_id AND e.student_id = $1
                        WHERE a.tenant_id = $2
                          AND a.status = 'published'
                          AND a.is_active = true
                          AND a.activity_type NOT IN ('delayed_assessment', 'immediate_assessment', 'relearning')
                          AND (a.available_from IS NULL OR a.available_from <= now())
                          AND (a.available_until IS NULL OR a.available_until > now())
                        ORDER BY a.created_at ASC
                        LIMIT 1;
                        """,
                        student_id,
                        tenant_id,
                    )
                    if teach_row:
                        plan_state = PlanStateEnum.COLD_START_TEACHER_PATH
                        teacher_micro_row = await active_conn.fetchrow(
                            """
                            SELECT m.id, m.title
                            FROM microcontents m
                            JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                            JOIN units u ON kc.unit_id = u.id
                            JOIN courses c ON u.course_id = c.id
                            JOIN sections s ON s.course_id = c.id
                            JOIN enrollments e ON e.section_id = s.id AND e.student_id = $1 AND e.tenant_id = $2
                            LEFT JOIN (
                                SELECT q.knowledge_component_id, MIN(aq.order_index) AS min_order
                                FROM activity_questions aq
                                JOIN questions q ON q.id = aq.question_id
                                WHERE aq.activity_id = $3
                                GROUP BY q.knowledge_component_id
                            ) act_kc ON act_kc.knowledge_component_id = kc.id
                            WHERE m.tenant_id = $2 AND m.is_published = true
                            ORDER BY
                                (act_kc.min_order IS NOT NULL) DESC,
                                act_kc.min_order ASC NULLS LAST,
                                (c.id = $4) DESC,
                                u.order_index ASC,
                                m.created_at ASC
                            LIMIT 1;
                            """,
                            student_id,
                            tenant_id,
                            teach_row["id"],
                            teach_row["course_id"],
                        )
                        if teacher_micro_row:
                            cold_start_ctx.initial_microcontent_id = teacher_micro_row["id"]
                            cold_start_ctx.initial_microcontent_title = teacher_micro_row["title"]
                    elif avail_micro_count > 0:
                        micro_row = await active_conn.fetchrow(
                            """
                            SELECT m.id, m.title
                            FROM microcontents m
                            JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                            JOIN units u ON kc.unit_id = u.id
                            JOIN courses c ON u.course_id = c.id
                            JOIN sections s ON s.course_id = c.id
                            JOIN enrollments e ON e.section_id = s.id AND e.student_id = $1
                            WHERE m.tenant_id = $2 AND m.is_published = true
                            ORDER BY m.created_at ASC
                            LIMIT 1;
                            """,
                            student_id,
                            tenant_id,
                        )
                        plan_state = PlanStateEnum.COLD_START_CATALOG
                        if micro_row:
                            cold_start_ctx.initial_microcontent_id = micro_row["id"]
                            cold_start_ctx.initial_microcontent_title = micro_row["title"]
                    else:
                        plan_state = PlanStateEnum.NO_CONTENT_AVAILABLE

            return StudentDashboardResponse(
                student_name=s_name,
                student_code=s_code,
                enrolled_courses=enrolled_courses,
                analytics=analytics,
                upcoming_reviews=upcoming_reviews,
                recent_activities=recent_acts[:5],
                plan_state=plan_state,
                study_condition=guard.study_condition,
                quarantine_active=guard.quarantine_active,
                quarantine_ends_at=guard.quarantine_ends_at,
                next_review_available_at=next_rev_available_at,
                pending_adaptation_attempt_id=pending_adapt_attempt_id,
                cold_start_context=cold_start_ctx,
                learning_plan=learning_plan,
                summary=summary_dict,
                last_activity=last_act_dict,
            )

    async def get_student_progress(
        self,
        tenant_id: UUID,
        student_id: UUID,
        conn: asyncpg.Connection | None = None,
    ) -> StudentProgressDetailResponse:
        """Fetch detailed student progress separating observed quiz performance from retention estimates."""
        async with self._connection_scope(conn) as active_conn:
            # 1. Fetch shared analytics directly without executing the full dashboard
            analytics = await self._fetch_student_analytics(
                tenant_id=tenant_id,
                student_id=student_id,
                conn=active_conn,
            )

            # 2. Score evolution
            evo_rows = await active_conn.fetch(
                """
                SELECT
                    to_char(qa.completed_at, 'DD Mon') AS date_label,
                    qa.score,
                    a.title AS activity_title
                FROM quiz_attempts qa
                JOIN activities a ON qa.activity_id = a.id
                JOIN enrollments e ON qa.enrollment_id = e.id
                WHERE e.student_id = $1 AND e.tenant_id = $2 AND qa.status = 'completed'
                ORDER BY qa.completed_at ASC
                LIMIT 20
                """,
                student_id,
                tenant_id,
            )
            evolution = [
                ScoreEvolutionItem(
                    date=r["date_label"],
                    accuracy=round(float(r["score"] or 0.0), 1),
                    activity_title=r["activity_title"],
                )
                for r in evo_rows
            ]

            # 3. KC Mastery breakdown (observational metrics vs predictive estimates)
            kc_rows = await active_conn.fetch(
                """
                WITH enrolled_courses AS (
                    SELECT DISTINCT c.id AS course_id, c.name AS course_name
                    FROM enrollments e
                    JOIN sections s ON s.id = e.section_id
                    JOIN courses c ON c.id = s.course_id
                    WHERE e.student_id = $1 AND e.tenant_id = $2
                ),
                ae_agg AS (
                    SELECT
                        knowledge_component_id,
                        COUNT(id)::int AS total_ans,
                        COUNT(id) FILTER (WHERE is_correct = true)::int AS correct_ans,
                        COUNT(DISTINCT attempt_id)::int AS attempts_count,
                        MAX(event_timestamp) AS last_activity_at
                    FROM answer_events
                    WHERE student_id = $1 AND tenant_id = $2
                    GROUP BY knowledge_component_id
                ),
                rec_comp AS (
                    SELECT knowledge_component_id, COUNT(*)::int AS completed_reviews
                    FROM recommendations
                    WHERE student_id = $1 AND status = 'completed'
                    GROUP BY knowledge_component_id
                )
                SELECT
                    kc.id AS kc_id,
                    kc.name AS kc_name,
                    u.title AS unit_title,
                    ec.course_name,
                    COALESCE(ae_agg.total_ans, 0)::int AS total_ans,
                    COALESCE(ae_agg.correct_ans, 0)::int AS correct_ans,
                    COALESCE(ae_agg.attempts_count, 0)::int AS attempts_count,
                    ae_agg.last_activity_at,
                    COALESCE(rec_comp.completed_reviews, 0)::int AS completed_reviews,
                    sks.p_mastery::float AS p_mastery,
                    sks.confidence::float AS confidence,
                    pred_lat.predicted_recall_probability::float AS latest_prediction,
                    mv.version AS model_version,
                    pred_lat.created_at AS prediction_estimated_at
                FROM enrolled_courses ec
                JOIN units u ON u.course_id = ec.course_id
                JOIN knowledge_components kc ON kc.unit_id = u.id
                LEFT JOIN ae_agg ON ae_agg.knowledge_component_id = kc.id
                LEFT JOIN rec_comp ON rec_comp.knowledge_component_id = kc.id
                LEFT JOIN student_knowledge_states sks
                    ON sks.student_id = $1 AND sks.knowledge_component_id = kc.id
                LEFT JOIN LATERAL (
                    SELECT p.predicted_recall_probability, p.model_version_id, p.created_at
                    FROM predictions p
                    WHERE p.student_id = $1 AND p.knowledge_component_id = kc.id
                    ORDER BY p.created_at DESC
                    LIMIT 1
                ) pred_lat ON true
                LEFT JOIN model_versions mv ON mv.id = pred_lat.model_version_id
                ORDER BY u.title, kc.name;
                """,
                student_id,
                tenant_id,
            )

            kc_dicts: list[dict[str, Any]] = []
            for kr in kc_rows:
                tot = kr["total_ans"]
                cor = kr["correct_ans"]
                acc = round((cor / tot) * 100.0, 1) if tot > 0 else 0.0
                obs_acc_ratio = round((cor / tot), 4) if tot > 0 else 0.0
                status_str = "Sin evaluar"
                if tot > 0:
                    status_str = "Consolidado" if acc >= 80.0 else ("En proceso" if acc >= 65.0 else "Refuerzo sugerido")

                ret_val = kr["latest_prediction"]
                ret_percent = round(float(ret_val) * 100.0, 1) if ret_val is not None else None
                band = map_retention_band(ret_val, tot)
                kc_id = kr["kc_id"]
                kc_name = kr["kc_name"]
                mv = kr["model_version"]

                kc_dicts.append(
                    {
                        "kc_id": kc_id,
                        "kc_name": kc_name,
                        "knowledge_component_id": kc_id,
                        "knowledge_component_name": kc_name,
                        "course_name": kr["course_name"],
                        "unit_title": kr["unit_title"],
                        "observed_accuracy": acc,
                        "total_answers": tot,
                        "status": status_str,
                        "estimated_retention": ret_percent,
                        "is_cold_start": tot < 3,
                        "retention_band": band,
                        "model_version": mv,
                        "disclaimer_code": "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE",
                        "observed_metrics": {
                            "attempts_count": kr["attempts_count"] or 0,
                            "total_answers": tot,
                            "correct_answers": cor,
                            "observed_accuracy": obs_acc_ratio,
                            "completed_reviews": kr["completed_reviews"] or 0,
                            "last_activity_at": kr["last_activity_at"],
                        },
                        "predictive_estimate": {
                            "p_mastery": kr["p_mastery"],
                            "estimated_retention": ret_val,
                            "confidence": kr["confidence"],
                            "retention_band": band,
                            "model_version": mv,
                            "estimated_at": kr["prediction_estimated_at"],
                            "disclaimer_code": "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE",
                        },
                    }
                )

            # 4. Completed activity history
            hist_rows = await active_conn.fetch(
                """
                SELECT
                    qa.id AS attempt_id,
                    a.id AS activity_id,
                    a.title AS activity_title,
                    c.name AS course_name,
                    qa.completed_at,
                    qa.score,
                    qa.status::text AS status
                FROM quiz_attempts qa
                JOIN activities a ON qa.activity_id = a.id
                JOIN courses c ON a.course_id = c.id
                JOIN enrollments e ON qa.enrollment_id = e.id
                WHERE e.student_id = $1 AND e.tenant_id = $2 AND qa.status = 'completed'
                ORDER BY qa.completed_at DESC
                LIMIT 15
                """,
                student_id,
                tenant_id,
            )
            activity_history = [
                StudentProgressActivityHistory(
                    attempt_id=r["attempt_id"],
                    activity_id=r["activity_id"],
                    activity_title=r["activity_title"],
                    course_name=r["course_name"],
                    completed_at=r["completed_at"],
                    score=round(float(r["score"] or 0.0), 1),
                    status=r["status"],
                )
                for r in hist_rows
            ]

            return StudentProgressDetailResponse.model_validate(
                {
                    "analytics": analytics,
                    "evolution": evolution,
                    "kc_breakdown": kc_dicts,
                    "activity_history": activity_history,
                }
            )
