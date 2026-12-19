"""PostgreSQL Repository for Activity and Questionnaire Management (Milestone M4)."""

import logging
from decimal import Decimal
from typing import Any
from uuid import UUID

import asyncpg

from app.core.config import settings
from app.schemas.activities import (
    ActivityCreateRequest,
    ActivityDetailResponse,
    ActivityListItem,
    ActivityQuestionDetail,
    ActivityResultsResponse,
    ActivitySectionDetail,
    ActivityStatus,
    ActivityType,
    ActivityUpdateRequest,
    AttemptStatus,
    CourseSectionItem,
    FeedbackPolicy,
    KCRelationshipCreateRequest,
    KCRelationshipItem,
    KCRelationshipTypeEnum,
    KCResultMetric,
    QuestionOptionDetail,
    QuestionResultMetric,
    SectionResultMetric,
    SectionStudyConfigUpdateRequest,
    StudentAttemptSummary,
    StudyConditionEnum,
)
from app.schemas.teacher_analytics import compute_low_sample_warning

logger = logging.getLogger(__name__)


class ActivityRepository:
    """Handles persistence and transactional operations for Activities and Questionnaires."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def is_teacher_authorized_for_course(
        self,
        tenant_id: UUID,
        teacher_id: UUID,
        course_id: UUID,
    ) -> bool:
        """Verify if teacher is assigned to at least one section of the course."""
        async with self.pool.acquire() as conn:
            val = await conn.fetchval(
                """
                SELECT EXISTS (
                    SELECT 1 FROM sections s
                    WHERE s.course_id = $1 AND s.teacher_id = $2 AND s.tenant_id = $3
                );
                """,
                course_id,
                teacher_id,
                tenant_id,
            )
            return bool(val)

    async def _verify_teacher_course_access(
        self,
        tenant_id: UUID,
        course_id: UUID,
        user_id: UUID | None,
        role: str,
        authorized_course_ids: set[str] | None = None,
        created_by: UUID | None = None,
    ) -> None:
        if role in ("admin", "super_admin"):
            return
        if not user_id:
            return
        if created_by and str(created_by) == str(user_id):
            return
        if authorized_course_ids and (str(course_id) in authorized_course_ids):
            return
        is_auth = await self.is_teacher_authorized_for_course(tenant_id, user_id, course_id)
        if not is_auth:
            raise PermissionError(f"Teacher {user_id} is not authorized for course {course_id}.")

    async def list_course_sections(
        self,
        tenant_id: UUID,
        course_id: UUID,
        teacher_id: UUID | None = None,
        role: str = "teacher",
    ) -> list[CourseSectionItem]:
        """List authorized sections for a course in the tenant."""
        async with self.pool.acquire() as conn:
            course_exists = await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM courses WHERE id = $1 AND tenant_id = $2);",
                course_id,
                tenant_id,
            )
            if not course_exists:
                raise KeyError(f"Course {course_id} not found.")

            if role in ("admin", "super_admin"):
                rows = await conn.fetch(
                    """
                    SELECT id, course_id, name, teacher_id,
                           study_condition::text AS study_condition,
                           pilot_start_at, quarantine_start_at, quarantine_end_at,
                           created_at
                    FROM sections
                    WHERE course_id = $1 AND tenant_id = $2
                    ORDER BY name ASC;
                    """,
                    course_id,
                    tenant_id,
                )
            else:
                if teacher_id is None:
                    raise PermissionError("Teacher identity is required to list course sections.")
                is_auth = await self.is_teacher_authorized_for_course(tenant_id, teacher_id, course_id)
                if not is_auth:
                    raise PermissionError(f"Teacher {teacher_id} is not authorized for course {course_id}.")
                rows = await conn.fetch(
                    """
                    SELECT id, course_id, name, teacher_id,
                           study_condition::text AS study_condition,
                           pilot_start_at, quarantine_start_at, quarantine_end_at,
                           created_at
                    FROM sections
                    WHERE course_id = $1 AND tenant_id = $2 AND teacher_id = $3
                    ORDER BY name ASC;
                    """,
                    course_id,
                    tenant_id,
                    teacher_id,
                )
            return [
                CourseSectionItem(
                    id=r["id"],
                    course_id=r["course_id"],
                    name=r["name"],
                    teacher_id=r["teacher_id"],
                    study_condition=StudyConditionEnum(r["study_condition"]),
                    pilot_start_at=r["pilot_start_at"],
                    quarantine_start_at=r["quarantine_start_at"],
                    quarantine_end_at=r["quarantine_end_at"],
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    async def _validate_item_pool_quarantine(
        self,
        conn: asyncpg.Connection,
        tenant_id: UUID,
        course_id: UUID,
        activity_type: str,
        question_ids: list[UUID],
        exclude_activity_id: UUID | None = None,
    ) -> None:
        """Enforce strict item quarantine between research assessments and practice pools."""
        if not question_ids:
            return

        if exclude_activity_id is not None:
            conflicts = await conn.fetch(
                """
                SELECT aq.question_id, a.id AS conflict_activity_id, a.activity_type::text AS conflict_type, a.title
                FROM activity_questions aq
                JOIN activities a ON a.id = aq.activity_id
                WHERE a.tenant_id = $1
                  AND a.course_id = $2
                  AND a.is_active = true
                  AND a.id <> $3
                  AND aq.question_id = ANY($4::uuid[]);
                """,
                tenant_id,
                course_id,
                exclude_activity_id,
                question_ids,
            )
        else:
            conflicts = await conn.fetch(
                """
                SELECT aq.question_id, a.id AS conflict_activity_id, a.activity_type::text AS conflict_type, a.title
                FROM activity_questions aq
                JOIN activities a ON a.id = aq.activity_id
                WHERE a.tenant_id = $1
                  AND a.course_id = $2
                  AND a.is_active = true
                  AND aq.question_id = ANY($3::uuid[]);
                """,
                tenant_id,
                course_id,
                question_ids,
            )

        practice_pool = {"practice", "formative", "remediation", "retention_check"}
        research_pre_imm = {"diagnostic", "immediate_assessment"}

        for row in conflicts:
            other_type = str(row["conflict_type"])
            qid = row["question_id"]
            if activity_type == "delayed_assessment":
                raise ValueError(
                    f"ITEM_QUARANTINE_VIOLATION: Question {qid} is already assigned to active activity '{row['title']}' ({other_type}). Delayed assessment items must be strictly disjoint."
                )
            if other_type == "delayed_assessment":
                raise ValueError(
                    f"ITEM_QUARANTINE_VIOLATION: Question {qid} is reserved for delayed assessment '{row['title']}' and cannot be reused in '{activity_type}'."
                )
            if activity_type in practice_pool and other_type in research_pre_imm:
                raise ValueError(
                    f"ITEM_QUARANTINE_VIOLATION: Question {qid} belongs to research instrument '{row['title']}' ({other_type}) and cannot be reused in adaptive practice '{activity_type}'."
                )
            if activity_type in research_pre_imm and other_type in practice_pool:
                raise ValueError(
                    f"ITEM_QUARANTINE_VIOLATION: Question {qid} belongs to practice activity '{row['title']}' ({other_type}) and cannot be reused in research instrument '{activity_type}'."
                )

    async def create_activity(
        self,
        tenant_id: UUID,
        created_by: UUID,
        payload: ActivityCreateRequest,
        role: str = "teacher",
        authorized_course_ids: set[str] | None = None,
    ) -> ActivityDetailResponse:
        """Create a new activity in draft status with sections and questions in a single transaction."""
        await self._verify_teacher_course_access(
            tenant_id=tenant_id,
            course_id=payload.course_id,
            user_id=created_by,
            role=role,
            authorized_course_ids=authorized_course_ids,
        )

        async with self.pool.acquire() as conn, conn.transaction():
            # 1. Validate course belongs to tenant
            course_row = await conn.fetchrow(
                "SELECT id, name FROM courses WHERE id = $1 AND tenant_id = $2 AND is_active = true;",
                payload.course_id,
                tenant_id,
            )
            if not course_row:
                raise ValueError(f"Course {payload.course_id} not found or inactive for tenant {tenant_id}.")

            # 2. Validate all section_ids belong to this course and tenant
            valid_sections = await conn.fetch(
                "SELECT id, name FROM sections WHERE id = ANY($1::uuid[]) AND course_id = $2 AND tenant_id = $3;",
                payload.section_ids,
                payload.course_id,
                tenant_id,
            )
            if len(valid_sections) != len(payload.section_ids):
                valid_ids = {r["id"] for r in valid_sections}
                missing = set(payload.section_ids) - valid_ids
                raise ValueError(f"Sections {missing} are invalid or do not belong to course {payload.course_id}.")

            # 3. Validate all question_ids exist, belong to tenant, are active and have options
            valid_questions = await conn.fetch(
                """
                SELECT q.id, q.question_text, q.question_type, q.difficulty,
                       q.knowledge_component_id, kc.name AS kc_name
                FROM questions q
                JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
                WHERE q.id = ANY($1::uuid[])
                  AND q.tenant_id = $2
                  AND q.is_active = true;
                """,
                payload.question_ids,
                tenant_id,
            )
            if len(valid_questions) != len(payload.question_ids):
                found_ids = {r["id"] for r in valid_questions}
                missing = set(payload.question_ids) - found_ids
                raise ValueError(f"Questions {missing} are unapproved, inactive, or not in the canonical bank.")

            # 3b. Enforce item quarantine (O0 / O1 / O2 / practice isolation)
            await self._validate_item_pool_quarantine(
                conn=conn,
                tenant_id=tenant_id,
                course_id=payload.course_id,
                activity_type=payload.activity_type.value,
                question_ids=payload.question_ids,
            )

            effective_mastery_criterion = payload.mastery_criterion_percent
            if (
                payload.activity_type == ActivityType.RELEARNING
                and effective_mastery_criterion is None
            ):
                effective_mastery_criterion = settings.DEFAULT_RELEARNING_MASTERY_PERCENT

            # 4. Insert into activities
            activity_row = await conn.fetchrow(
                """
                INSERT INTO activities (
                    tenant_id, course_id, created_by, title, description,
                    activity_type, status, feedback_policy, max_attempts,
                    time_limit_minutes, available_from, available_until,
                    mastery_criterion_percent, is_active
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    $6::activity_type_enum, 'draft'::activity_status_enum,
                    $7::feedback_policy_enum, $8,
                    $9, $10, $11,
                    $12, true
                )
                RETURNING id, created_at, updated_at;
                """,
                tenant_id,
                payload.course_id,
                created_by,
                payload.title,
                payload.description,
                payload.activity_type.value,
                payload.feedback_policy.value,
                payload.max_attempts,
                payload.time_limit_minutes,
                payload.available_from,
                payload.available_until,
                effective_mastery_criterion,
            )
            activity_id = activity_row["id"]

            # 5. Insert activity_sections
            section_records = [
                (tenant_id, activity_id, sec_id) for sec_id in payload.section_ids
            ]
            await conn.executemany(
                """
                INSERT INTO activity_sections (tenant_id, activity_id, section_id)
                VALUES ($1, $2, $3)
                ON CONFLICT (activity_id, section_id) DO NOTHING;
                """,
                section_records,
            )

            # 6. Insert activity_questions preserving ordering
            question_records = [
                (activity_id, q_id, idx + 1)
                for idx, q_id in enumerate(payload.question_ids)
            ]
            await conn.executemany(
                """
                INSERT INTO activity_questions (activity_id, question_id, order_index)
                VALUES ($1, $2, $3)
                ON CONFLICT (activity_id, question_id) DO UPDATE SET order_index = EXCLUDED.order_index;
                """,
                question_records,
            )

        return await self.get_activity_by_id(tenant_id, activity_id)

    async def update_activity(
        self,
        tenant_id: UUID,
        activity_id: UUID,
        payload: ActivityUpdateRequest,
        user_id: UUID | None = None,
        role: str = "teacher",
        authorized_course_ids: set[str] | None = None,
    ) -> ActivityDetailResponse:
        """Update activity metadata or question associations (only if allowed)."""
        async with self.pool.acquire() as conn, conn.transaction():
            # Check activity existence
            current = await conn.fetchrow(
                """
                SELECT id, course_id, status, created_by, activity_type::text AS activity_type,
                       available_from, available_until, mastery_criterion_percent
                FROM activities
                WHERE id = $1 AND tenant_id = $2;
                """,
                activity_id,
                tenant_id,
            )
            if not current:
                raise KeyError(f"Activity {activity_id} not found.")

            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=current["course_id"],
                user_id=user_id,
                role=role,
                authorized_course_ids=authorized_course_ids,
                created_by=current["created_by"],
            )


            if current["status"] == "closed":
                raise ValueError("Cannot modify a closed activity.")

            target_activity_type = (
                payload.activity_type.value
                if payload.activity_type is not None
                else str(current["activity_type"])
            )
            merged_from = payload.available_from if payload.available_from is not None else current["available_from"]
            merged_until = payload.available_until if payload.available_until is not None else current["available_until"]
            if merged_from is not None and merged_until is not None and merged_until <= merged_from:
                raise ValueError("available_until must be strictly later than available_from.")

            # If modifying questions, check if any attempts exist
            if payload.question_ids is not None:
                attempts_count = await conn.fetchval(
                    "SELECT COUNT(*) FROM quiz_attempts WHERE activity_id = $1;",
                    activity_id,
                )
                if attempts_count > 0:
                    raise ValueError("Cannot alter questions for an activity that already has registered student attempts.")

                # Validate new questions
                valid_questions = await conn.fetch(
                    "SELECT id FROM questions WHERE id = ANY($1::uuid[]) AND tenant_id = $2 AND is_active = true;",
                    payload.question_ids,
                    tenant_id,
                )
                if len(valid_questions) != len(payload.question_ids):
                    raise ValueError("Some questions are invalid or inactive.")

                await self._validate_item_pool_quarantine(
                    conn=conn,
                    tenant_id=tenant_id,
                    course_id=current["course_id"],
                    activity_type=target_activity_type,
                    question_ids=payload.question_ids,
                    exclude_activity_id=activity_id,
                )

                # Replace activity_questions
                await conn.execute("DELETE FROM activity_questions WHERE activity_id = $1;", activity_id)
                question_records = [
                    (activity_id, q_id, idx + 1)
                    for idx, q_id in enumerate(payload.question_ids)
                ]
                await conn.executemany(
                    "INSERT INTO activity_questions (activity_id, question_id, order_index) VALUES ($1, $2, $3);",
                    question_records,
                )
            elif payload.activity_type is not None and payload.activity_type.value != str(current["activity_type"]):
                existing_q_rows = await conn.fetch(
                    "SELECT question_id FROM activity_questions WHERE activity_id = $1;",
                    activity_id,
                )
                await self._validate_item_pool_quarantine(
                    conn=conn,
                    tenant_id=tenant_id,
                    course_id=current["course_id"],
                    activity_type=target_activity_type,
                    question_ids=[r["question_id"] for r in existing_q_rows],
                    exclude_activity_id=activity_id,
                )

            # If modifying sections
            if payload.section_ids is not None:
                valid_sections = await conn.fetch(
                    "SELECT id FROM sections WHERE id = ANY($1::uuid[]) AND course_id = $2 AND tenant_id = $3;",
                    payload.section_ids,
                    current["course_id"],
                    tenant_id,
                )
                if len(valid_sections) != len(payload.section_ids):
                    raise ValueError("Some sections are invalid.")

                await conn.execute("DELETE FROM activity_sections WHERE activity_id = $1;", activity_id)
                section_records = [
                    (tenant_id, activity_id, sec_id) for sec_id in payload.section_ids
                ]
                await conn.executemany(
                    "INSERT INTO activity_sections (tenant_id, activity_id, section_id) VALUES ($1, $2, $3);",
                    section_records,
                )

            # Update core fields if provided
            updates = []
            params: list[Any] = [activity_id, tenant_id]

            def add_update(col: str, val: Any) -> None:
                nonlocal params
                if val is not None:
                    params.append(val)
                    updates.append(f"{col} = ${len(params)}")

            add_update("title", payload.title)
            add_update("description", payload.description)
            if payload.activity_type:
                add_update("activity_type", payload.activity_type.value)
            if payload.feedback_policy:
                add_update("feedback_policy", payload.feedback_policy.value)
            add_update("max_attempts", payload.max_attempts)
            add_update("time_limit_minutes", payload.time_limit_minutes)
            add_update("available_from", payload.available_from)
            add_update("available_until", payload.available_until)
            if payload.mastery_criterion_percent is not None:
                add_update("mastery_criterion_percent", payload.mastery_criterion_percent)
            elif (
                payload.activity_type == ActivityType.RELEARNING
                and current["mastery_criterion_percent"] is None
            ):
                add_update("mastery_criterion_percent", settings.DEFAULT_RELEARNING_MASTERY_PERCENT)

            if updates:
                query = f"""
                UPDATE activities
                SET {', '.join(updates)}, updated_at = now()
                WHERE id = $1 AND tenant_id = $2;
                """
                await conn.execute(query, *params)

        return await self.get_activity_by_id(tenant_id, activity_id)

    async def publish_activity(
        self,
        tenant_id: UUID,
        activity_id: UUID,
        user_id: UUID | None = None,
        role: str = "teacher",
        authorized_course_ids: set[str] | None = None,
    ) -> ActivityDetailResponse:
        """Atomically transition activity to published status."""
        async with self.pool.acquire() as conn, conn.transaction():
            activity = await conn.fetchrow(
                "SELECT id, course_id, status, created_by FROM activities WHERE id = $1 AND tenant_id = $2;",
                activity_id,
                tenant_id,
            )
            if not activity:
                raise KeyError(f"Activity {activity_id} not found.")

            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=activity["course_id"],
                user_id=user_id,
                role=role,
                authorized_course_ids=authorized_course_ids,
                created_by=activity["created_by"],
            )


            # Check question count >= 1
            q_count = await conn.fetchval(
                "SELECT COUNT(*) FROM activity_questions WHERE activity_id = $1;",
                activity_id,
            )
            if q_count == 0:
                raise ValueError("Cannot publish an activity with zero questions.")

            # Check section count >= 1
            s_count = await conn.fetchval(
                "SELECT COUNT(*) FROM activity_sections WHERE activity_id = $1;",
                activity_id,
            )
            if s_count == 0:
                raise ValueError("Cannot publish an activity with zero target sections.")

            await conn.execute(
                """
                UPDATE activities
                SET status = 'published'::activity_status_enum,
                    published_at = COALESCE(published_at, now()),
                    updated_at = now()
                WHERE id = $1 AND tenant_id = $2;
                """,
                activity_id,
                tenant_id,
            )

        return await self.get_activity_by_id(tenant_id, activity_id)

    async def list_teacher_activities(
        self,
        tenant_id: UUID,
        teacher_id: UUID,
        role: str,
        course_id: UUID | None = None,
        status: ActivityStatus | None = None,
    ) -> list[ActivityListItem]:
        """List activities for teacher's courses with metrics."""
        async with self.pool.acquire() as conn:
            where_clauses = ["a.tenant_id = $1"]
            params: list[Any] = [tenant_id]

            if role != "admin" and role != "super_admin":
                # Only activities created by teacher or assigned to at least one of teacher's sections
                params.append(teacher_id)
                where_clauses.append(
                    f"""(
                        a.created_by = ${len(params)} OR
                        EXISTS (
                            SELECT 1
                            FROM activity_sections acts
                            JOIN sections s ON s.id = acts.section_id
                            WHERE acts.activity_id = a.id
                              AND s.teacher_id = ${len(params)}
                              AND s.tenant_id = $1
                        )
                    )"""
                )

            if course_id:
                params.append(course_id)
                where_clauses.append(f"a.course_id = ${len(params)}")

            if status:
                params.append(status.value)
                where_clauses.append(f"a.status = ${len(params)}::activity_status_enum")

            where_sql = " AND ".join(where_clauses)
            query = f"""
            SELECT a.id, a.tenant_id, a.course_id, c.name AS course_name,
                   a.title, a.description, a.activity_type::text, a.status::text,
                   a.feedback_policy::text, a.max_attempts, a.time_limit_minutes,
                   a.available_from, a.available_until, a.mastery_criterion_percent, a.published_at,
                   a.created_by, a.created_at, a.updated_at,
                   (SELECT COUNT(*) FROM activity_questions aq WHERE aq.activity_id = a.id) AS questions_count,
                   (SELECT COUNT(*) FROM activity_sections acts WHERE acts.activity_id = a.id) AS sections_count,
                   (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.activity_id = a.id) AS attempts_count
            FROM activities a
            JOIN courses c ON c.id = a.course_id
            WHERE {where_sql}
            ORDER BY a.created_at DESC;
            """
            rows = await conn.fetch(query, *params)

            # Also fetch sections for each activity
            results: list[ActivityListItem] = []
            for row in rows:
                act_id = row["id"]
                sec_rows = await conn.fetch(
                    """
                    SELECT s.id AS section_id, s.name AS section_name
                    FROM activity_sections acts
                    JOIN sections s ON s.id = acts.section_id
                    WHERE acts.activity_id = $1;
                    """,
                    act_id,
                )
                sections = [
                    ActivitySectionDetail(section_id=sr["section_id"], section_name=sr["section_name"])
                    for sr in sec_rows
                ]

                results.append(
                    ActivityListItem(
                        id=row["id"],
                        tenant_id=row["tenant_id"],
                        course_id=row["course_id"],
                        course_name=row["course_name"],
                        title=row["title"],
                        description=row["description"],
                        activity_type=ActivityType(row["activity_type"]),
                        status=ActivityStatus(row["status"]),
                        feedback_policy=FeedbackPolicy(row["feedback_policy"]),
                        max_attempts=row["max_attempts"],
                        time_limit_minutes=row["time_limit_minutes"],
                        available_from=row["available_from"],
                        available_until=row["available_until"],
                        mastery_criterion_percent=(
                            float(row["mastery_criterion_percent"])
                            if row["mastery_criterion_percent"] is not None
                            else None
                        ),
                        published_at=row["published_at"],
                        created_by=row["created_by"],
                        created_at=row["created_at"],
                        updated_at=row["updated_at"],
                        questions_count=row["questions_count"],
                        sections_count=row["sections_count"],
                        attempts_count=row["attempts_count"],
                        sections=sections,
                    )
                )

            return results

    async def get_activity_by_id(
        self,
        tenant_id: UUID,
        activity_id: UUID,
        user_id: UUID | None = None,
        role: str = "teacher",
        authorized_course_ids: set[str] | None = None,
    ) -> ActivityDetailResponse:
        """Fetch full activity details including questions and options."""
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT a.id, a.tenant_id, a.course_id, c.name AS course_name,
                       a.title, a.description, a.activity_type::text, a.status::text,
                       a.feedback_policy::text, a.max_attempts, a.time_limit_minutes,
                       a.available_from, a.available_until, a.mastery_criterion_percent, a.published_at,
                       a.created_by, a.created_at, a.updated_at,
                       (SELECT COUNT(*) FROM activity_questions aq WHERE aq.activity_id = a.id) AS questions_count,
                       (SELECT COUNT(*) FROM activity_sections acts WHERE acts.activity_id = a.id) AS sections_count,
                       (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.activity_id = a.id) AS attempts_count
                FROM activities a
                JOIN courses c ON c.id = a.course_id
                WHERE a.id = $1 AND a.tenant_id = $2;
                """,
                activity_id,
                tenant_id,
            )
            if not row:
                raise KeyError(f"Activity {activity_id} not found.")

            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=row["course_id"],
                user_id=user_id,
                role=role,
                authorized_course_ids=authorized_course_ids,
                created_by=row["created_by"],
            )
            if role == "teacher" and user_id is not None:
                act_secs = await conn.fetch(
                    """
                    SELECT s.teacher_id
                    FROM activity_sections acts
                    JOIN sections s ON s.id = acts.section_id
                    WHERE acts.activity_id = $1 AND s.tenant_id = $2;
                    """,
                    activity_id,
                    tenant_id,
                )
                if (
                    act_secs
                    and str(row["created_by"] or "") != str(user_id)
                    and not any(str(sr["teacher_id"]) == str(user_id) for sr in act_secs)
                ):
                    raise PermissionError(
                        f"Teacher {user_id} is not authorized for sections of activity {activity_id}."
                    )


            # Sections
            sec_rows = await conn.fetch(
                """
                SELECT s.id AS section_id, s.name AS section_name
                FROM activity_sections acts
                JOIN sections s ON s.id = acts.section_id
                WHERE acts.activity_id = $1;
                """,
                activity_id,
            )
            sections = [
                ActivitySectionDetail(section_id=sr["section_id"], section_name=sr["section_name"])
                for sr in sec_rows
            ]

            # Questions with KCs and options
            q_rows = await conn.fetch(
                """
                SELECT aq.order_index, q.id AS question_id, q.question_text,
                       q.question_type, q.difficulty, q.knowledge_component_id,
                       kc.name AS kc_name
                FROM activity_questions aq
                JOIN questions q ON q.id = aq.question_id
                JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
                WHERE aq.activity_id = $1
                ORDER BY aq.order_index ASC;
                """,
                activity_id,
            )

            questions: list[ActivityQuestionDetail] = []
            for qr in q_rows:
                q_id = qr["question_id"]
                opt_rows = await conn.fetch(
                    """
                    SELECT id, option_text, is_correct, order_index
                    FROM question_options
                    WHERE question_id = $1
                    ORDER BY order_index ASC;
                    """,
                    q_id,
                )
                options = [
                    QuestionOptionDetail(
                        id=opt["id"],
                        option_text=opt["option_text"],
                        is_correct=opt["is_correct"],
                        order_index=opt["order_index"],
                    )
                    for opt in opt_rows
                ]

                diff = qr["difficulty"]
                diff_val = float(diff) if isinstance(diff, (Decimal, int, float)) else 0.5

                questions.append(
                    ActivityQuestionDetail(
                        question_id=qr["question_id"],
                        question_text=qr["question_text"],
                        question_type=qr["question_type"],
                        knowledge_component_id=qr["knowledge_component_id"],
                        knowledge_component_name=qr["kc_name"],
                        difficulty=diff_val,
                        order_index=qr["order_index"],
                        options=options,
                    )
                )

            return ActivityDetailResponse(
                id=row["id"],
                tenant_id=row["tenant_id"],
                course_id=row["course_id"],
                course_name=row["course_name"],
                title=row["title"],
                description=row["description"],
                activity_type=ActivityType(row["activity_type"]),
                status=ActivityStatus(row["status"]),
                feedback_policy=FeedbackPolicy(row["feedback_policy"]),
                max_attempts=row["max_attempts"],
                time_limit_minutes=row["time_limit_minutes"],
                available_from=row["available_from"],
                available_until=row["available_until"],
                mastery_criterion_percent=(
                    float(row["mastery_criterion_percent"])
                    if row["mastery_criterion_percent"] is not None
                    else None
                ),
                published_at=row["published_at"],
                created_by=row["created_by"],
                created_at=row["created_at"],
                updated_at=row["updated_at"],
                questions_count=row["questions_count"],
                sections_count=row["sections_count"],
                attempts_count=row["attempts_count"],
                sections=sections,
                questions=questions,
            )

    async def get_activity_results(
        self,
        tenant_id: UUID,
        activity_id: UUID,
        user_id: UUID | None = None,
        role: str = "teacher",
        authorized_course_ids: set[str] | None = None,
    ) -> ActivityResultsResponse:
        """Calculate aggregated results and student attempts breakdown for teacher analytics."""
        async with self.pool.acquire() as conn:
            act_row = await conn.fetchrow(
                """
                SELECT a.id, a.title, a.activity_type::text AS activity_type, a.course_id, a.created_by, c.name AS course_name
                FROM activities a
                JOIN courses c ON c.id = a.course_id
                WHERE a.id = $1 AND a.tenant_id = $2;
                """,
                activity_id,
                tenant_id,
            )
            if not act_row:
                raise KeyError(f"Activity {activity_id} not found.")

            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=act_row["course_id"],
                user_id=user_id,
                role=role,
                authorized_course_ids=authorized_course_ids,
                created_by=act_row["created_by"],
            )

            act_sec_rows = await conn.fetch(
                """
                SELECT s.id, s.teacher_id
                FROM activity_sections acts
                JOIN sections s ON s.id = acts.section_id
                WHERE acts.activity_id = $1 AND s.tenant_id = $2;
                """,
                activity_id,
                tenant_id,
            )

            if role == "teacher" and user_id is not None:
                scoped_sec_ids = [
                    r["id"]
                    for r in act_sec_rows
                    if str(r["teacher_id"]) == str(user_id)
                ]
                if (
                    act_sec_rows
                    and not scoped_sec_ids
                    and str(act_row["created_by"] or "") != str(user_id)
                ):
                    raise PermissionError(
                        f"Teacher {user_id} is not assigned to any section of activity {activity_id}."
                    )
            else:
                scoped_sec_ids = [r["id"] for r in act_sec_rows]

            # Total enrolled students across authorized sections
            total_enrolled = (
                await conn.fetchval(
                    """
                    SELECT COUNT(DISTINCT e.student_id)::int
                    FROM enrollments e
                    WHERE e.section_id = ANY($1::uuid[]) AND e.tenant_id = $2;
                    """,
                    scoped_sec_ids,
                    tenant_id,
                )
                or 0
            ) if scoped_sec_ids else 0

            # Attempts metrics scoped strictly to authorized sections
            attempt_stats = (
                await conn.fetchrow(
                    """
                    SELECT COUNT(qa.id)::int AS total_attempts,
                           COUNT(qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_attempts,
                           COUNT(DISTINCT qa.student_id)::int AS participating_students,
                           COALESCE(AVG(qa.score) FILTER (WHERE qa.status = 'completed'), 0.0)::float AS avg_score,
                           MIN(qa.started_at) AS min_att_ts,
                           MAX(COALESCE(qa.completed_at, qa.started_at)) AS max_att_ts
                    FROM quiz_attempts qa
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE qa.activity_id = $1
                      AND qa.tenant_id = $2
                      AND e.section_id = ANY($3::uuid[]);
                    """,
                    activity_id,
                    tenant_id,
                    scoped_sec_ids,
                )
                if scoped_sec_ids
                else None
            )
            total_attempts = int(attempt_stats["total_attempts"]) if attempt_stats else 0
            completed_attempts = int(attempt_stats["completed_attempts"]) if attempt_stats else 0
            participating_students = int(attempt_stats["participating_students"]) if attempt_stats else 0
            avg_score = float(attempt_stats["avg_score"] or 0.0) if attempt_stats else 0.0
            part_rate = (
                round((participating_students / total_enrolled) * 100.0, 1)
                if total_enrolled > 0
                else 0.0
            )

            # Root answer-event window and deduplicated event sample metadata
            root_ans_stats = (
                await conn.fetchrow(
                    """
                    WITH latest_events AS (
                        SELECT DISTINCT ON (ae.attempt_id, ae.question_id)
                               ae.student_id, ae.event_timestamp
                        FROM answer_events ae
                        JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                        JOIN enrollments e ON e.id = qa.enrollment_id
                        WHERE ae.activity_id = $1
                          AND ae.tenant_id = $2
                          AND e.section_id = ANY($3::uuid[])
                        ORDER BY ae.attempt_id, ae.question_id, ae.event_timestamp DESC, ae.question_sequence DESC
                    )
                    SELECT COUNT(DISTINCT student_id)::int AS stu_cnt,
                           COUNT(*)::int AS evt_cnt,
                           MIN(event_timestamp) AS period_start,
                           MAX(event_timestamp) AS period_end
                    FROM latest_events;
                    """,
                    activity_id,
                    tenant_id,
                    scoped_sec_ids,
                )
                if scoped_sec_ids
                else None
            )
            ans_stu_cnt = int(root_ans_stats["stu_cnt"]) if root_ans_stats else 0
            ans_evt_cnt = int(root_ans_stats["evt_cnt"]) if root_ans_stats else 0
            root_sample_students = max(participating_students, ans_stu_cnt)
            root_sample_events = ans_evt_cnt if ans_evt_cnt > 0 else total_attempts
            root_period_start = (
                root_ans_stats["period_start"]
                if root_ans_stats and root_ans_stats["period_start"] is not None
                else (attempt_stats["min_att_ts"] if attempt_stats else None)
            )
            root_period_end = (
                root_ans_stats["period_end"]
                if root_ans_stats and root_ans_stats["period_end"] is not None
                else (attempt_stats["max_att_ts"] if attempt_stats else None)
            )
            root_low_sample = compute_low_sample_warning(
                root_sample_students, root_sample_events
            )

            # Breakdown per authorized section
            sec_breakdown_rows = (
                await conn.fetch(
                    """
                    WITH sec_latest AS (
                        SELECT DISTINCT ON (ae.attempt_id, ae.question_id)
                               e.section_id, ae.student_id, ae.event_timestamp
                        FROM answer_events ae
                        JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                        JOIN enrollments e ON e.id = qa.enrollment_id
                        WHERE ae.activity_id = $1
                          AND ae.tenant_id = $2
                          AND e.section_id = ANY($3::uuid[])
                        ORDER BY ae.attempt_id, ae.question_id, ae.event_timestamp DESC, ae.question_sequence DESC
                    ),
                    sec_ans_agg AS (
                        SELECT section_id,
                               COUNT(DISTINCT student_id)::int AS ans_stu_cnt,
                               COUNT(*)::int AS ans_evt_cnt,
                               MIN(event_timestamp) AS period_start,
                               MAX(event_timestamp) AS period_end
                        FROM sec_latest
                        GROUP BY section_id
                    )
                    SELECT s.id AS section_id, s.name AS section_name,
                           COUNT(DISTINCT e.student_id)::int AS enrolled_count,
                           COUNT(DISTINCT qa.student_id)::int AS participating_students,
                           COUNT(qa.id) FILTER (WHERE qa.status = 'completed')::int AS completed_attempts,
                           COALESCE(AVG(qa.score) FILTER (WHERE qa.status = 'completed'), 0.0)::float AS average_score,
                           MIN(qa.started_at) AS min_att_ts,
                           MAX(COALESCE(qa.completed_at, qa.started_at)) AS max_att_ts,
                           COALESCE(MAX(saa.ans_stu_cnt), 0)::int AS ans_stu_cnt,
                           COALESCE(MAX(saa.ans_evt_cnt), 0)::int AS ans_evt_cnt,
                           MAX(saa.period_start) AS ans_period_start,
                           MAX(saa.period_end) AS ans_period_end
                    FROM activity_sections acts
                    JOIN sections s ON s.id = acts.section_id
                    LEFT JOIN enrollments e ON e.section_id = s.id AND e.tenant_id = $2
                    LEFT JOIN quiz_attempts qa ON qa.enrollment_id = e.id AND qa.activity_id = acts.activity_id
                    LEFT JOIN sec_ans_agg saa ON saa.section_id = s.id
                    WHERE acts.activity_id = $1 AND s.id = ANY($3::uuid[])
                    GROUP BY s.id, s.name
                    ORDER BY s.name ASC;
                    """,
                    activity_id,
                    tenant_id,
                    scoped_sec_ids,
                )
                if scoped_sec_ids
                else []
            )
            sections_breakdown: list[SectionResultMetric] = []
            for sb in sec_breakdown_rows:
                sec_stu = max(int(sb["participating_students"] or 0), int(sb["ans_stu_cnt"] or 0))
                sec_evts = (
                    int(sb["ans_evt_cnt"])
                    if int(sb["ans_evt_cnt"] or 0) > 0
                    else int(sb["completed_attempts"] or 0)
                )
                sections_breakdown.append(
                    SectionResultMetric(
                        section_id=sb["section_id"],
                        section_name=sb["section_name"],
                        enrolled_count=sb["enrolled_count"],
                        participating_students=sb["participating_students"],
                        completed_attempts=sb["completed_attempts"],
                        average_score=round(float(sb["average_score"]), 2),
                        sample_size_students=sec_stu,
                        sample_size_events=sec_evts,
                        period_start=sb["ans_period_start"] or sb["min_att_ts"],
                        period_end=sb["ans_period_end"] or sb["max_att_ts"],
                        low_sample_warning=compute_low_sample_warning(sec_stu, sec_evts),
                    )
                )

            # Breakdown per question (latest answer per attempt, scoped to authorized sections)
            q_breakdown_rows = await conn.fetch(
                """
                WITH latest_events AS (
                    SELECT DISTINCT ON (ae.attempt_id, ae.question_id)
                           ae.question_id, ae.student_id, ae.is_correct, ae.event_timestamp
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE ae.activity_id = $1
                      AND ae.tenant_id = $2
                      AND e.section_id = ANY($3::uuid[])
                    ORDER BY ae.attempt_id, ae.question_id, ae.event_timestamp DESC, ae.question_sequence DESC
                )
                SELECT aq.order_index, q.id AS question_id, q.question_text,
                       q.knowledge_component_id, kc.name AS kc_name,
                       COUNT(le.question_id)::int AS total_answers,
                       COUNT(le.question_id) FILTER (WHERE le.is_correct = true)::int AS correct_answers,
                       COUNT(DISTINCT le.student_id)::int AS sample_size_students,
                       MIN(le.event_timestamp) AS period_start,
                       MAX(le.event_timestamp) AS period_end
                FROM activity_questions aq
                JOIN questions q ON q.id = aq.question_id
                JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
                LEFT JOIN latest_events le ON le.question_id = q.id
                WHERE aq.activity_id = $1
                GROUP BY aq.order_index, q.id, q.question_text, q.knowledge_component_id, kc.name
                ORDER BY aq.order_index ASC;
                """,
                activity_id,
                tenant_id,
                scoped_sec_ids or [],
            )
            questions_breakdown: list[QuestionResultMetric] = []
            for qb in q_breakdown_rows:
                tot = int(qb["total_answers"] or 0)
                cor = int(qb["correct_answers"] or 0)
                q_stu = int(qb["sample_size_students"] or 0)
                acc = round((cor / tot) * 100.0, 1) if tot > 0 else 0.0
                err = round(100.0 - acc, 1) if tot > 0 else None
                questions_breakdown.append(
                    QuestionResultMetric(
                        question_id=qb["question_id"],
                        question_text=qb["question_text"],
                        knowledge_component_id=qb["knowledge_component_id"],
                        knowledge_component_name=qb["kc_name"],
                        total_answers=tot,
                        correct_answers=cor,
                        accuracy_rate=acc,
                        error_rate=err,
                        order_index=qb["order_index"],
                        sample_size_students=q_stu,
                        sample_size_events=tot,
                        period_start=qb["period_start"],
                        period_end=qb["period_end"],
                        low_sample_warning=compute_low_sample_warning(q_stu, tot),
                    )
                )

            # Breakdown per Knowledge Component (latest answer per attempt, scoped to authorized sections)
            kc_breakdown_rows = await conn.fetch(
                """
                WITH latest_events AS (
                    SELECT DISTINCT ON (ae.attempt_id, ae.question_id)
                           ae.knowledge_component_id, ae.student_id, ae.is_correct, ae.event_timestamp
                    FROM answer_events ae
                    JOIN quiz_attempts qa ON qa.id = ae.attempt_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    WHERE ae.activity_id = $1
                      AND ae.tenant_id = $2
                      AND e.section_id = ANY($3::uuid[])
                    ORDER BY ae.attempt_id, ae.question_id, ae.event_timestamp DESC, ae.question_sequence DESC
                )
                SELECT kc.id AS kc_id, kc.name AS kc_name,
                       COUNT(le.knowledge_component_id)::int AS total_answers,
                       COUNT(le.knowledge_component_id) FILTER (WHERE le.is_correct = true)::int AS correct_answers,
                       COUNT(DISTINCT le.student_id)::int AS sample_size_students,
                       MIN(le.event_timestamp) AS period_start,
                       MAX(le.event_timestamp) AS period_end
                FROM activity_questions aq
                JOIN questions q ON q.id = aq.question_id
                JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
                LEFT JOIN latest_events le ON le.knowledge_component_id = kc.id
                WHERE aq.activity_id = $1
                GROUP BY kc.id, kc.name
                ORDER BY kc.name ASC;
                """,
                activity_id,
                tenant_id,
                scoped_sec_ids or [],
            )
            kc_breakdown = [
                KCResultMetric(
                    knowledge_component_id=kcb["kc_id"],
                    knowledge_component_name=kcb["kc_name"],
                    total_answers=int(kcb["total_answers"] or 0),
                    correct_answers=int(kcb["correct_answers"] or 0),
                    mastery_rate=(
                        round((kcb["correct_answers"] / kcb["total_answers"]) * 100.0, 1)
                        if kcb["total_answers"] > 0
                        else 0.0
                    ),
                    sample_size_students=int(kcb["sample_size_students"] or 0),
                    sample_size_events=int(kcb["total_answers"] or 0),
                    period_start=kcb["period_start"],
                    period_end=kcb["period_end"],
                    low_sample_warning=compute_low_sample_warning(
                        int(kcb["sample_size_students"] or 0),
                        int(kcb["total_answers"] or 0),
                    ),
                )
                for kcb in kc_breakdown_rows
            ]

            # Student attempts list (strictly scoped to authorized sections, zero PII)
            attempts_rows = (
                await conn.fetch(
                    """
                    SELECT qa.id AS attempt_id, qa.student_id, p.full_name AS student_name,
                           p.student_code, s.name AS section_name, qa.attempt_number,
                           qa.status::text, qa.score, qa.started_at, qa.completed_at,
                           qa.total_questions, qa.correct_answers
                    FROM quiz_attempts qa
                    JOIN profiles p ON p.id = qa.student_id
                    JOIN enrollments e ON e.id = qa.enrollment_id
                    JOIN sections s ON s.id = e.section_id
                    WHERE qa.activity_id = $1
                      AND qa.tenant_id = $2
                      AND e.section_id = ANY($3::uuid[])
                    ORDER BY qa.started_at DESC;
                    """,
                    activity_id,
                    tenant_id,
                    scoped_sec_ids,
                )
                if scoped_sec_ids
                else []
            )
            student_attempts = [
                StudentAttemptSummary(
                    attempt_id=ar["attempt_id"],
                    student_id=ar["student_id"],
                    student_name=ar["student_name"],
                    student_code=ar["student_code"],
                    section_name=ar["section_name"],
                    attempt_number=ar["attempt_number"],
                    status=AttemptStatus(ar["status"]),
                    score=float(ar["score"]) if ar["score"] is not None else None,
                    started_at=ar["started_at"],
                    completed_at=ar["completed_at"],
                    total_questions=ar["total_questions"],
                    correct_answers=ar["correct_answers"],
                )
                for ar in attempts_rows
            ]

            return ActivityResultsResponse(
                activity_id=act_row["id"],
                activity_title=act_row["title"],
                activity_type=ActivityType(act_row["activity_type"]),
                course_id=act_row["course_id"],
                course_name=act_row["course_name"],
                total_enrolled=total_enrolled,
                total_attempts=total_attempts,
                completed_attempts=completed_attempts,
                participation_rate=part_rate,
                average_score=round(avg_score, 2),
                sample_size_students=root_sample_students,
                sample_size_events=root_sample_events,
                period_start=root_period_start,
                period_end=root_period_end,
                low_sample_warning=root_low_sample,
                sections_breakdown=sections_breakdown,
                questions_breakdown=questions_breakdown,
                kc_breakdown=kc_breakdown,
                student_attempts=student_attempts,
            )

    async def update_section_study_config(
        self,
        tenant_id: UUID,
        section_id: UUID,
        payload: SectionStudyConfigUpdateRequest,
        user_id: UUID,
        role: str,
    ) -> CourseSectionItem:
        """Update quasi-experimental study condition and pilot/quarantine dates on a section."""
        async with self.pool.acquire() as conn, conn.transaction():
            sec = await conn.fetchrow(
                """
                SELECT id, course_id, name, teacher_id,
                       study_condition::text AS study_condition,
                       pilot_start_at, quarantine_start_at, quarantine_end_at, created_at
                FROM sections
                WHERE id = $1 AND tenant_id = $2
                FOR UPDATE;
                """,
                section_id,
                tenant_id,
            )
            if not sec:
                raise KeyError(f"Section {section_id} not found.")

            if role not in ("admin", "super_admin") and str(sec["teacher_id"]) != str(user_id):
                raise PermissionError(f"Teacher {user_id} is not authorized to configure section {section_id}.")

            fields_set = payload.model_fields_set
            new_condition = (
                payload.study_condition.value
                if "study_condition" in fields_set and payload.study_condition is not None
                else str(sec["study_condition"])
            )
            new_pilot_start = payload.pilot_start_at if "pilot_start_at" in fields_set else sec["pilot_start_at"]
            new_q_start = payload.quarantine_start_at if "quarantine_start_at" in fields_set else sec["quarantine_start_at"]
            new_q_end = payload.quarantine_end_at if "quarantine_end_at" in fields_set else sec["quarantine_end_at"]

            if new_q_start is not None and new_q_end is not None and new_q_end <= new_q_start:
                raise ValueError("quarantine_end_at must be strictly later than quarantine_start_at.")

            updated = await conn.fetchrow(
                """
                UPDATE sections
                SET study_condition = $1::study_condition_enum,
                    pilot_start_at = $2,
                    quarantine_start_at = $3,
                    quarantine_end_at = $4
                WHERE id = $5 AND tenant_id = $6
                RETURNING id, course_id, name, teacher_id,
                          study_condition::text AS study_condition,
                          pilot_start_at, quarantine_start_at, quarantine_end_at, created_at;
                """,
                new_condition,
                new_pilot_start,
                new_q_start,
                new_q_end,
                section_id,
                tenant_id,
            )
            return CourseSectionItem(
                id=updated["id"],
                course_id=updated["course_id"],
                name=updated["name"],
                teacher_id=updated["teacher_id"],
                study_condition=StudyConditionEnum(updated["study_condition"]),
                pilot_start_at=updated["pilot_start_at"],
                quarantine_start_at=updated["quarantine_start_at"],
                quarantine_end_at=updated["quarantine_end_at"],
                created_at=updated["created_at"],
            )

    async def list_kc_relationships(
        self,
        tenant_id: UUID,
        course_id: UUID,
        user_id: UUID,
        role: str,
    ) -> list[KCRelationshipItem]:
        """List Knowledge Component relationships for a course."""
        if role not in ("admin", "super_admin", "researcher"):
            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=course_id,
                user_id=user_id,
                role=role,
            )
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT
                    kr.id, kr.tenant_id, kr.source_kc_id, src.name AS source_kc_name,
                    kr.target_kc_id, tgt.name AS target_kc_name,
                    kr.relationship_type::text AS relationship_type,
                    kr.strength::float AS strength,
                    kr.created_by, kr.created_at
                FROM kc_relationships kr
                JOIN knowledge_components src ON src.id = kr.source_kc_id
                JOIN units u_src ON u_src.id = src.unit_id
                JOIN knowledge_components tgt ON tgt.id = kr.target_kc_id
                WHERE kr.tenant_id = $1 AND u_src.course_id = $2
                ORDER BY kr.created_at DESC;
                """,
                tenant_id,
                course_id,
            )
            return [
                KCRelationshipItem(
                    id=r["id"],
                    tenant_id=r["tenant_id"],
                    source_kc_id=r["source_kc_id"],
                    source_kc_name=r["source_kc_name"],
                    target_kc_id=r["target_kc_id"],
                    target_kc_name=r["target_kc_name"],
                    relationship_type=KCRelationshipTypeEnum(r["relationship_type"]),
                    strength=float(r["strength"]),
                    created_by=r["created_by"],
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    async def create_kc_relationship(
        self,
        tenant_id: UUID,
        payload: KCRelationshipCreateRequest,
        user_id: UUID,
        role: str,
    ) -> KCRelationshipItem:
        """Create a Knowledge Component relationship edge (Table 1 VI)."""
        async with self.pool.acquire() as conn, conn.transaction():
            kc_rows = await conn.fetch(
                """
                SELECT kc.id, kc.name, u.course_id
                FROM knowledge_components kc
                JOIN units u ON u.id = kc.unit_id
                WHERE kc.tenant_id = $1 AND kc.id = ANY($2::uuid[]);
                """,
                tenant_id,
                [payload.source_kc_id, payload.target_kc_id],
            )
            if len(kc_rows) != 2:
                raise ValueError("Both source_kc_id and target_kc_id must exist within the active tenant.")

            by_id = {r["id"]: r for r in kc_rows}
            src_row = by_id[payload.source_kc_id]
            tgt_row = by_id[payload.target_kc_id]

            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=src_row["course_id"],
                user_id=user_id,
                role=role,
            )

            try:
                inserted = await conn.fetchrow(
                    """
                    INSERT INTO kc_relationships (
                        tenant_id, source_kc_id, target_kc_id,
                        relationship_type, strength, created_by
                    ) VALUES (
                        $1, $2, $3, $4::kc_relationship_type_enum, $5, $6
                    )
                    RETURNING id, created_at;
                    """,
                    tenant_id,
                    payload.source_kc_id,
                    payload.target_kc_id,
                    payload.relationship_type.value,
                    payload.strength,
                    user_id,
                )
            except asyncpg.UniqueViolationError as exc:
                raise ValueError("This Knowledge Component relationship already exists.") from exc

            return KCRelationshipItem(
                id=inserted["id"],
                tenant_id=tenant_id,
                source_kc_id=payload.source_kc_id,
                source_kc_name=src_row["name"],
                target_kc_id=payload.target_kc_id,
                target_kc_name=tgt_row["name"],
                relationship_type=payload.relationship_type,
                strength=payload.strength,
                created_by=user_id,
                created_at=inserted["created_at"],
            )

    async def delete_kc_relationship(
        self,
        tenant_id: UUID,
        relationship_id: UUID,
        user_id: UUID,
        role: str,
    ) -> None:
        """Delete a Knowledge Component relationship edge."""
        async with self.pool.acquire() as conn, conn.transaction():
            rel = await conn.fetchrow(
                """
                SELECT kr.id, u.course_id
                FROM kc_relationships kr
                JOIN knowledge_components kc ON kc.id = kr.source_kc_id
                JOIN units u ON u.id = kc.unit_id
                WHERE kr.id = $1 AND kr.tenant_id = $2;
                """,
                relationship_id,
                tenant_id,
            )
            if not rel:
                raise KeyError(f"KC relationship {relationship_id} not found.")

            await self._verify_teacher_course_access(
                tenant_id=tenant_id,
                course_id=rel["course_id"],
                user_id=user_id,
                role=role,
            )

            await conn.execute(
                "DELETE FROM kc_relationships WHERE id = $1 AND tenant_id = $2;",
                relationship_id,
                tenant_id,
            )
