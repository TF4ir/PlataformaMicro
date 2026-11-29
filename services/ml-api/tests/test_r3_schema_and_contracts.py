"""Verification tests for R3.0 Schema and Contract Readiness.

Verifies:
- V04: ENUM values and strict sort ordering for recommendation_status_enum
- V09: learning_origin_enum and adaptation_status_enum values
- V01: Physical structure, nullability, and defaults of content_exposure_events
- V07: Extended columns, defaults, FKs, and CHECK constraints on recommendations and quiz_attempts
- V05: Partial unique index uq_recommendations_active_student_kc on active statuses
- V06: validate_recommendation_ownership trigger enforcing tenant and student boundaries
- Strict append-only immutability of answer_events and content_exposure_events
"""

import os
import uuid

import asyncpg
import pytest

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@localhost:54322/postgres",
)


@pytest.fixture
async def db_conn():
    conn = await asyncpg.connect(DATABASE_URL)
    yield conn
    await conn.close()


@pytest.mark.asyncio
async def test_v04_recommendation_status_enum_values_and_ordering(db_conn: asyncpg.Connection):
    """V04: Verify recommendation_status_enum contains in_progress placed specifically after delivered."""
    rows = await db_conn.fetch(
        """
        SELECT enumlabel, enumsortorder
        FROM pg_enum
        WHERE enumtypid = 'public.recommendation_status_enum'::regtype
        ORDER BY enumsortorder ASC;
        """
    )
    labels = [r["enumlabel"] for r in rows]
    expected = ["pending", "delivered", "in_progress", "completed", "dismissed", "expired"]
    assert labels == expected, f"Expected enum order {expected}, got {labels}"


@pytest.mark.asyncio
async def test_v09_learning_origin_and_adaptation_enums(db_conn: asyncpg.Connection):
    """V09: Verify learning_origin_enum and adaptation_status_enum exist with all canonical values."""
    origin_rows = await db_conn.fetch(
        """
        SELECT enumlabel FROM pg_enum
        WHERE enumtypid = 'public.learning_origin_enum'::regtype;
        """
    )
    origins = {r["enumlabel"] for r in origin_rows}
    assert origins == {"recommendation", "catalog", "diagnostic", "direct", "legacy_unknown"}

    adaptation_rows = await db_conn.fetch(
        """
        SELECT enumlabel FROM pg_enum
        WHERE enumtypid = 'public.adaptation_status_enum'::regtype;
        """
    )
    statuses = {r["enumlabel"] for r in adaptation_rows}
    assert statuses == {"not_applicable", "pending", "completed", "failed"}


@pytest.mark.asyncio
async def test_v01_content_exposure_events_structure(db_conn: asyncpg.Connection):
    """V01: Verify physical table content_exposure_events exists with required columns, types, and defaults."""
    reg = await db_conn.fetchval("SELECT to_regclass('public.content_exposure_events');")
    assert reg is not None

    cols = await db_conn.fetch(
        """
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_name = 'content_exposure_events';
        """
    )
    col_map = {r["column_name"]: r for r in cols}
    assert "id" in col_map
    assert "tenant_id" in col_map
    assert "student_id" in col_map
    assert "microcontent_id" in col_map
    assert "origin" in col_map
    assert "recommendation_id" in col_map
    assert col_map["origin"]["is_nullable"] == "NO"
    assert "legacy_unknown" in (col_map["origin"]["column_default"] or "")
    assert col_map["recommendation_id"]["is_nullable"] == "YES"


@pytest.mark.asyncio
async def test_v07_recommendations_and_quiz_attempts_structure(db_conn: asyncpg.Connection):
    """V07: Verify new columns, nullabilities, and defaults on recommendations and quiz_attempts."""
    # Recommendations columns
    rec_cols = await db_conn.fetch(
        """
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_name = 'recommendations';
        """
    )
    rec_map = {r["column_name"]: r for r in rec_cols}
    assert "started_at" in rec_map
    assert rec_map["started_at"]["is_nullable"] == "YES"
    assert "requires_quiz" in rec_map
    assert rec_map["requires_quiz"]["is_nullable"] == "NO"
    assert rec_map["requires_quiz"]["column_default"] == "false"
    assert "linked_activity_id" in rec_map
    assert rec_map["linked_activity_id"]["is_nullable"] == "YES"

    # Quiz attempts columns
    qa_cols = await db_conn.fetch(
        """
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_name = 'quiz_attempts';
        """
    )
    qa_map = {r["column_name"]: r for r in qa_cols}
    assert "origin" in qa_map
    assert qa_map["origin"]["is_nullable"] == "NO"
    assert "legacy_unknown" in (qa_map["origin"]["column_default"] or "")
    assert "recommendation_id" in qa_map
    assert qa_map["recommendation_id"]["is_nullable"] == "YES"
    assert "adaptation_status" in qa_map
    assert qa_map["adaptation_status"]["is_nullable"] == "NO"
    assert "not_applicable" in (qa_map["adaptation_status"]["column_default"] or "")
    assert "adaptation_error_code" in qa_map
    assert qa_map["adaptation_error_code"]["is_nullable"] == "YES"
    assert "adaptation_updated_at" in qa_map
    assert qa_map["adaptation_updated_at"]["is_nullable"] == "YES"


@pytest.mark.asyncio
async def test_v05_and_unique_active_recommendation_index(db_conn: asyncpg.Connection):
    """V05: Verify uq_recommendations_active_student_kc prevents duplicates in active states."""
    try:
        async with db_conn.transaction():
            sample = await db_conn.fetchrow(
                """
                SELECT r.tenant_id, r.student_id, r.knowledge_component_id, r.microcontent_id
                FROM public.recommendations r
                LIMIT 1;
                """
            )
            assert sample is not None
            tenant_id = sample["tenant_id"]
            student_id = sample["student_id"]
            kc_id = sample["knowledge_component_id"]
            mc_id = sample["microcontent_id"]

            await db_conn.execute(
                """
                DELETE FROM public.recommendations
                WHERE student_id = $1 AND knowledge_component_id = $2
                  AND status IN ('pending', 'delivered', 'in_progress');
                """,
                student_id,
                kc_id,
            )

            # Insert first active recommendation
            rec_id_1 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO public.recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, policy_name, policy_version
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test 1', 'pending', 'p', '1.0');
                """,
                rec_id_1,
                tenant_id,
                student_id,
                kc_id,
                mc_id,
            )

            # Attempting to insert a second active recommendation for same student + KC must fail
            rec_id_2 = uuid.uuid4()
            with pytest.raises(asyncpg.UniqueViolationError):
                async with db_conn.transaction():
                    await db_conn.execute(
                        """
                        INSERT INTO public.recommendations (
                            id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                            selection_method, decision_reason, status, policy_name, policy_version
                        ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test 2', 'in_progress', 'p', '1.0');
                        """,
                        rec_id_2,
                        tenant_id,
                        student_id,
                        kc_id,
                        mc_id,
                    )

            # But inserting terminal recommendations (e.g. completed) for same student + KC must succeed
            rec_id_3 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO public.recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, policy_name, policy_version
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test 3', 'completed', 'p', '1.0');
                """,
                rec_id_3,
                tenant_id,
                student_id,
                kc_id,
                mc_id,
            )
            raise asyncpg.exceptions.QueryCanceledError("Rollback test transaction")
    except asyncpg.exceptions.QueryCanceledError:
        pass


@pytest.mark.asyncio
async def test_recommendations_requires_quiz_constraint(db_conn: asyncpg.Connection):
    """Verify chk_recommendations_requires_quiz_activity and FK fk_recommendations_linked_activity."""
    sample = await db_conn.fetchrow(
        "SELECT tenant_id, student_id, knowledge_component_id, microcontent_id FROM public.recommendations LIMIT 1;"
    )
    activity = await db_conn.fetchrow("SELECT id FROM public.activities LIMIT 1;")

    try:
        async with db_conn.transaction():
            # 1. requires_quiz = True with linked_activity_id = NULL must fail CheckViolationError
            with pytest.raises(asyncpg.CheckViolationError):
                async with db_conn.transaction():
                    await db_conn.execute(
                        """
                        INSERT INTO public.recommendations (
                            id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                            selection_method, decision_reason, status, policy_name, policy_version,
                            requires_quiz, linked_activity_id
                        ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test', 'expired', 'p', '1.0', true, NULL);
                        """,
                        uuid.uuid4(),
                        sample["tenant_id"],
                        sample["student_id"],
                        sample["knowledge_component_id"],
                        sample["microcontent_id"],
                    )

            # 2. requires_quiz = True with nonexistent activity must fail ForeignKeyViolationError
            with pytest.raises(asyncpg.ForeignKeyViolationError):
                async with db_conn.transaction():
                    await db_conn.execute(
                        """
                        INSERT INTO public.recommendations (
                            id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                            selection_method, decision_reason, status, policy_name, policy_version,
                            requires_quiz, linked_activity_id
                        ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test', 'expired', 'p', '1.0', true, $6);
                        """,
                        uuid.uuid4(),
                        sample["tenant_id"],
                        sample["student_id"],
                        sample["knowledge_component_id"],
                        sample["microcontent_id"],
                        uuid.uuid4(),
                    )

            # 3. requires_quiz = True with valid activity must succeed
            rec_id_valid = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO public.recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, policy_name, policy_version,
                    requires_quiz, linked_activity_id
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test valid', 'expired', 'p', '1.0', true, $6);
                """,
                rec_id_valid,
                sample["tenant_id"],
                sample["student_id"],
                sample["knowledge_component_id"],
                sample["microcontent_id"],
                activity["id"],
            )

            # 4. requires_quiz = False with NULL activity must succeed
            rec_id_no_quiz = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO public.recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, policy_name, policy_version,
                    requires_quiz, linked_activity_id
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test no quiz', 'expired', 'p', '1.0', false, NULL);
                """,
                rec_id_no_quiz,
                sample["tenant_id"],
                sample["student_id"],
                sample["knowledge_component_id"],
                sample["microcontent_id"],
            )

            raise asyncpg.exceptions.QueryCanceledError("Rollback test transaction")
    except asyncpg.exceptions.QueryCanceledError:
        pass


@pytest.mark.asyncio
async def test_quiz_attempts_origin_recommendation_constraint(db_conn: asyncpg.Connection):
    """Verify chk_quiz_attempts_origin_recommendation."""
    sample = await db_conn.fetchrow(
        "SELECT tenant_id, enrollment_id, activity_id, student_id FROM public.quiz_attempts LIMIT 1;"
    )
    # 1. origin = recommendation with recommendation_id = NULL must fail
    with pytest.raises(asyncpg.CheckViolationError):
        async with db_conn.transaction():
            await db_conn.execute(
                """
                INSERT INTO public.quiz_attempts (
                    id, tenant_id, enrollment_id, activity_id, student_id,
                    origin, recommendation_id
                ) VALUES ($1, $2, $3, $4, $5, 'recommendation', NULL);
                """,
                uuid.uuid4(),
                sample["tenant_id"],
                sample["enrollment_id"],
                sample["activity_id"],
                sample["student_id"],
            )

    # 2. origin != recommendation with recommendation_id NOT NULL must fail CheckViolationError
    rec = await db_conn.fetchrow(
        "SELECT id FROM public.recommendations WHERE student_id = $1 AND tenant_id = $2 LIMIT 1;",
        sample["student_id"],
        sample["tenant_id"],
    )
    if rec:
        with pytest.raises(asyncpg.CheckViolationError):
            async with db_conn.transaction():
                await db_conn.execute(
                    """
                    INSERT INTO public.quiz_attempts (
                        id, tenant_id, enrollment_id, activity_id, student_id,
                        origin, recommendation_id
                    ) VALUES ($1, $2, $3, $4, $5, 'catalog', $6);
                    """,
                    uuid.uuid4(),
                    sample["tenant_id"],
                    sample["enrollment_id"],
                    sample["activity_id"],
                    sample["student_id"],
                    rec["id"],
                )


@pytest.mark.asyncio
async def test_content_exposure_events_origin_recommendation_constraint(db_conn: asyncpg.Connection):
    """Verify chk_content_exposure_events_origin_recommendation."""
    sample = await db_conn.fetchrow(
        """
        SELECT tenant_id, student_id, student_id_pseudo, microcontent_id, knowledge_component_id
        FROM public.content_exposure_events
        LIMIT 1;
        """
    )
    # 1. origin = recommendation with recommendation_id = NULL must fail CheckViolationError
    with pytest.raises(asyncpg.CheckViolationError):
        async with db_conn.transaction():
            await db_conn.execute(
                """
                INSERT INTO public.content_exposure_events (
                    id, tenant_id, student_id, student_id_pseudo, microcontent_id,
                    knowledge_component_id, started_at, session_id, idempotency_key,
                    origin, recommendation_id
                ) VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8, 'recommendation', NULL);
                """,
                uuid.uuid4(),
                sample["tenant_id"],
                sample["student_id"],
                sample["student_id_pseudo"],
                sample["microcontent_id"],
                sample["knowledge_component_id"],
                uuid.uuid4(),
                uuid.uuid4(),
            )

    # 2. origin != recommendation with recommendation_id NOT NULL must fail CheckViolationError
    rec = await db_conn.fetchrow(
        "SELECT id FROM public.recommendations WHERE student_id = $1 AND tenant_id = $2 LIMIT 1;",
        sample["student_id"],
        sample["tenant_id"],
    )
    if rec:
        with pytest.raises(asyncpg.CheckViolationError):
            async with db_conn.transaction():
                await db_conn.execute(
                    """
                    INSERT INTO public.content_exposure_events (
                        id, tenant_id, student_id, student_id_pseudo, microcontent_id,
                        knowledge_component_id, started_at, session_id, idempotency_key,
                        origin, recommendation_id
                    ) VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8, 'catalog', $9);
                    """,
                    uuid.uuid4(),
                    sample["tenant_id"],
                    sample["student_id"],
                    sample["student_id_pseudo"],
                    sample["microcontent_id"],
                    sample["knowledge_component_id"],
                    uuid.uuid4(),
                    uuid.uuid4(),
                    rec["id"],
                )


@pytest.mark.asyncio
async def test_v06_ownership_trigger_security_validation(db_conn: asyncpg.Connection):
    """V06: Verify validate_recommendation_ownership blocks nonexistent, cross-student, or cross-tenant linkage."""
    students = await db_conn.fetch("SELECT id, tenant_id FROM public.profiles WHERE role = 'student' LIMIT 2;")
    if len(students) < 2:
        pytest.skip("Requires at least 2 students to test cross-student isolation")

    student_a = students[0]
    student_b = students[1]

    try:
        async with db_conn.transaction():
            rec_id = uuid.uuid4()
            kc = await db_conn.fetchrow("SELECT id FROM public.knowledge_components LIMIT 1;")
            mc = await db_conn.fetchrow("SELECT id FROM public.microcontents LIMIT 1;")
            activity = await db_conn.fetchrow("SELECT id FROM public.activities LIMIT 1;")

            await db_conn.execute(
                """
                INSERT INTO public.recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, policy_name, policy_version
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model', 'test isolation', 'expired', 'p', '1.0');
                """,
                rec_id,
                student_a["tenant_id"],
                student_a["id"],
                kc["id"],
                mc["id"],
            )

            enrollment_a = await db_conn.fetchrow(
                "SELECT id FROM public.enrollments WHERE student_id = $1 LIMIT 1;",
                student_a["id"],
            )
            enrollment_b = await db_conn.fetchrow(
                "SELECT id FROM public.enrollments WHERE student_id = $1 LIMIT 1;",
                student_b["id"],
            )

            # Case 1: Non-existent recommendation_id must be rejected
            with pytest.raises(asyncpg.RaiseError) as exc_info:
                async with db_conn.transaction():
                    await db_conn.execute(
                        """
                        INSERT INTO public.quiz_attempts (
                            id, tenant_id, enrollment_id, activity_id, student_id,
                            origin, recommendation_id
                        ) VALUES ($1, $2, $3, $4, $5, 'recommendation', $6);
                        """,
                        uuid.uuid4(),
                        student_a["tenant_id"],
                        enrollment_a["id"],
                        activity["id"],
                        student_a["id"],
                        uuid.uuid4(),
                    )
            assert "does not exist" in str(exc_info.value)

            # Case 2: student_b tries to link student_a's recommendation_id in quiz_attempt -> REJECTED
            if enrollment_b:
                with pytest.raises(asyncpg.RaiseError) as exc_info:
                    async with db_conn.transaction():
                        await db_conn.execute(
                            """
                            INSERT INTO public.quiz_attempts (
                                id, tenant_id, enrollment_id, activity_id, student_id,
                                origin, recommendation_id
                            ) VALUES ($1, $2, $3, $4, $5, 'recommendation', $6);
                            """,
                            uuid.uuid4(),
                            student_b["tenant_id"],
                            enrollment_b["id"],
                            activity["id"],
                            student_b["id"],
                            rec_id,
                        )
                assert "does not belong to student" in str(exc_info.value)

            # Case 3: student_b tries to link student_a's recommendation_id in content_exposure_event -> REJECTED
            with pytest.raises(asyncpg.RaiseError) as exc_info:
                async with db_conn.transaction():
                    await db_conn.execute(
                        """
                        INSERT INTO public.content_exposure_events (
                            id, tenant_id, student_id, student_id_pseudo, microcontent_id,
                            knowledge_component_id, started_at, session_id, idempotency_key,
                            origin, recommendation_id
                        ) VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8, 'recommendation', $9);
                        """,
                        uuid.uuid4(),
                        student_b["tenant_id"],
                        student_b["id"],
                        uuid.uuid4(),
                        mc["id"],
                        kc["id"],
                        uuid.uuid4(),
                        uuid.uuid4(),
                        rec_id,
                    )
            assert "does not belong to student" in str(exc_info.value)

            # Case 4: student_a attempts linkage with a forged foreign tenant_id -> REJECTED
            foreign_tenant = uuid.uuid4()
            with pytest.raises(asyncpg.RaiseError) as exc_info:
                async with db_conn.transaction():
                    await db_conn.execute(
                        """
                        INSERT INTO public.quiz_attempts (
                            id, tenant_id, enrollment_id, activity_id, student_id,
                            origin, recommendation_id
                        ) VALUES ($1, $2, $3, $4, $5, 'recommendation', $6);
                        """,
                        uuid.uuid4(),
                        foreign_tenant,
                        enrollment_a["id"],
                        activity["id"],
                        student_a["id"],
                        rec_id,
                    )
            assert "does not belong to student" in str(exc_info.value)

            # Case 5: Legitimate linkage with student_a (the real owner) and correct tenant -> SUCCEEDS
            attempt_id = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO public.quiz_attempts (
                    id, tenant_id, enrollment_id, activity_id, student_id,
                    origin, recommendation_id
                ) VALUES ($1, $2, $3, $4, $5, 'recommendation', $6);
                """,
                attempt_id,
                student_a["tenant_id"],
                enrollment_a["id"],
                activity["id"],
                student_a["id"],
                rec_id,
            )

            # Case 6: Attempting to update student_id on attempt to another student while rec is linked -> REJECTED
            with pytest.raises(asyncpg.RaiseError) as exc_info:
                async with db_conn.transaction():
                    await db_conn.execute(
                        "UPDATE public.quiz_attempts SET student_id = $1 WHERE id = $2;",
                        student_b["id"],
                        attempt_id,
                    )
            assert "does not belong to student" in str(exc_info.value)

            raise asyncpg.exceptions.QueryCanceledError("Rollback test transaction")
    except asyncpg.exceptions.QueryCanceledError:
        pass


@pytest.mark.asyncio
async def test_immutability_of_append_only_tables(db_conn: asyncpg.Connection):
    """Verify that answer_events and content_exposure_events strictly forbid UPDATE, DELETE, and TRUNCATE."""
    # Test answer_events update and delete rejection
    row = await db_conn.fetchrow("SELECT id FROM public.answer_events LIMIT 1;")
    if row:
        with pytest.raises(asyncpg.PostgresError) as exc_info:
            await db_conn.execute(
                "UPDATE public.answer_events SET is_correct = NOT is_correct WHERE id = $1;",
                row["id"],
            )
        assert "append-only" in str(exc_info.value).lower()

        with pytest.raises(asyncpg.PostgresError) as exc_info:
            await db_conn.execute(
                "DELETE FROM public.answer_events WHERE id = $1;",
                row["id"],
            )
        assert "append-only" in str(exc_info.value).lower()

    # Test content_exposure_events update and delete rejection
    exp_row = await db_conn.fetchrow("SELECT id FROM public.content_exposure_events LIMIT 1;")
    if exp_row:
        with pytest.raises(asyncpg.PostgresError) as exc_info:
            await db_conn.execute(
                "UPDATE public.content_exposure_events SET duration_seconds = 999 WHERE id = $1;",
                exp_row["id"],
            )
        assert "append-only" in str(exc_info.value).lower()

        with pytest.raises(asyncpg.PostgresError) as exc_info:
            await db_conn.execute(
                "DELETE FROM public.content_exposure_events WHERE id = $1;",
                exp_row["id"],
            )
        assert "append-only" in str(exc_info.value).lower()
