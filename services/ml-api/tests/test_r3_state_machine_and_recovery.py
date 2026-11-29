"""Comprehensive Integration Tests for Milestone R3.1:
1. Recommendation State Machine (/start, /complete, terminal rejection, availability check)
2. Rule V10 (Expiration with active attempt forces attempt to 'abandoned' and releases uniqueness constraint)
3. Traceability of Origin (content_exposure_events and quiz_attempts origin validation & ownership)
4. Phase A / Phase B Submit & Recover Adaptation (Controlled partial failure, recovery idempotency)
5. Dashboard Plan State Precedence & Progress Observed vs Predictive Separation
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import asyncpg
import httpx
import jwt
import pytest

from app.core.config import settings
from app.main import app

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/plataformamicro_test",
)


def create_student_token(student_id: uuid.UUID, tenant_id: uuid.UUID) -> str:
    now = datetime.now(UTC)
    payload = {
        "iss": "http://127.0.0.1:54321/auth/v1",
        "sub": str(student_id),
        "email": f"student-{student_id.hex[:6]}@pilot.edu.pe",
        "role": "authenticated",
        "app_metadata": {
            "provider": "email",
            "role": "student",
            "tenant_id": str(tenant_id),
        },
        "user_metadata": {
            "role": "student",
            "tenant_id": str(tenant_id),
        },
        "aud": "authenticated",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=2)).timestamp()),
    }
    return jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")


@pytest.fixture(autouse=True)
async def setup_app_db_pool():
    import app.content_generation.infrastructure.database as db_mod

    pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5)
    db_mod._POOL = pool
    yield pool
    await pool.close()
    db_mod._POOL = None


@pytest.fixture
async def db_conn():
    conn = await asyncpg.connect(DATABASE_URL)
    yield conn
    await conn.close()


@pytest.fixture
async def r3_env(db_conn: asyncpg.Connection):
    tenant_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3)",
        tenant_id,
        "Colegio Piloto R3",
        f"pilot-r3-{uuid.uuid4().hex[:6]}",
    )

    teacher_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO auth.users (id, email) VALUES ($1, $2)",
        teacher_id,
        f"teacher-{teacher_id.hex[:6]}@pilot.edu.pe",
    )
    await db_conn.execute(
        "INSERT INTO profiles (id, tenant_id, full_name, role) VALUES ($1, $2, $3, 'teacher'::user_role)",
        teacher_id,
        tenant_id,
        "Profesor R3",
    )

    student1_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO auth.users (id, email) VALUES ($1, $2)",
        student1_id,
        f"student1-{student1_id.hex[:6]}@pilot.edu.pe",
    )
    await db_conn.execute(
        "INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES ($1, $2, $3, 'student'::user_role, $4)",
        student1_id,
        tenant_id,
        "Estudiante 1 R3",
        f"EST-R3-{uuid.uuid4().hex[:6]}",
    )

    student2_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO auth.users (id, email) VALUES ($1, $2)",
        student2_id,
        f"student2-{student2_id.hex[:6]}@pilot.edu.pe",
    )
    await db_conn.execute(
        "INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES ($1, $2, $3, 'student'::user_role, $4)",
        student2_id,
        tenant_id,
        "Estudiante 2 R3",
        f"EST-R3-2-{uuid.uuid4().hex[:6]}",
    )

    course_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO courses (id, tenant_id, code, name, description, is_active) VALUES ($1, $2, $3, $4, $5, true)",
        course_id,
        tenant_id,
        "QUI-501",
        "Química Orgánica",
        "5to de Secundaria",
    )

    section1_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES ($1, $2, $3, $4, '5to A')",
        section1_id,
        tenant_id,
        course_id,
        teacher_id,
    )

    section2_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES ($1, $2, $3, $4, '5to B')",
        section2_id,
        tenant_id,
        course_id,
        teacher_id,
    )

    enr1_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5)",
        enr1_id,
        tenant_id,
        student1_id,
        section1_id,
        uuid.uuid4(),
    )

    enr2_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5)",
        enr2_id,
        tenant_id,
        student2_id,
        section2_id,
        uuid.uuid4(),
    )

    unit_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES ($1, $2, $3, 'Hidrocarburos', 1)",
        unit_id,
        tenant_id,
        course_id,
    )

    kc_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO knowledge_components (id, tenant_id, unit_id, name, description, difficulty_prior) VALUES ($1, $2, $3, $4, $5, 0.400)",
        kc_id,
        tenant_id,
        unit_id,
        "Alcanos y Alquenos",
        "Nomenclatura y reacciones de alcanos y alquenos",
    )

    microcontent_id = uuid.uuid4()
    content_body = {
        "summary": "Resumen de alcanos y alquenos",
        "sections": [{"id": 1, "navTitle": "Nomenclatura", "heading": "Alcanos", "durationMinutes": 3}],
    }
    await db_conn.execute(
        """
        INSERT INTO microcontents (
            id, tenant_id, knowledge_component_id, title,
            content_type, content_body, is_published, estimated_duration_seconds, created_by
        ) VALUES ($1, $2, $3, $4, 'text_summary'::content_type_enum, $5::jsonb, true, 180, $6)
        """,
        microcontent_id,
        tenant_id,
        kc_id,
        "Microlección: Alcanos",
        json.dumps(content_body),
        teacher_id,
    )

    q_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO questions (
            id, tenant_id, knowledge_component_id, question_text, explanation, difficulty, created_by, is_active
        ) VALUES ($1, $2, $3, '¿Cuál es la fórmula general de los alcanos?', 'C_n H_2n+2.', 0.450, $4, true)
        """,
        q_id,
        tenant_id,
        kc_id,
        teacher_id,
    )

    opt_correct_id = uuid.uuid4()
    opt_incorrect_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO question_options (id, question_id, option_text, is_correct, order_index) VALUES
            ($1, $2, 'CnH2n+2', true, 1),
            ($3, $2, 'CnH2n', false, 2)
        """,
        opt_correct_id,
        q_id,
        opt_incorrect_id,
    )

    activity_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO activities (
            id, tenant_id, course_id, title, activity_type,
            feedback_policy, max_attempts, is_active, status, created_by
        ) VALUES ($1, $2, $3, 'Práctica: Alcanos', 'practice'::activity_type_enum, 'immediate_with_explanation'::feedback_policy_enum, 3, true, 'published', $4)
        """,
        activity_id,
        tenant_id,
        course_id,
        teacher_id,
    )

    await db_conn.execute(
        "INSERT INTO activity_sections (activity_id, section_id, tenant_id) VALUES ($1, $2, $3)",
        activity_id,
        section1_id,
        tenant_id,
    )

    await db_conn.execute(
        "INSERT INTO activity_questions (activity_id, question_id, order_index) VALUES ($1, $2, 1)",
        activity_id,
        q_id,
    )

    return {
        "tenant_id": tenant_id,
        "teacher_id": teacher_id,
        "student1_id": student1_id,
        "student2_id": student2_id,
        "course_id": course_id,
        "section1_id": section1_id,
        "section2_id": section2_id,
        "kc_id": kc_id,
        "microcontent_id": microcontent_id,
        "q_id": q_id,
        "opt_correct_id": opt_correct_id,
        "opt_incorrect_id": opt_incorrect_id,
        "activity_id": activity_id,
    }


class TestR3StateMachineAndRecovery:
    """Rigorous tests for recommendation lifecycle, origin traceability, and recovery."""

    @pytest.mark.asyncio
    async def test_recommendation_start_lifecycle_and_idempotency(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # Create a pending recommendation
        rec_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, expires_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo preventivo sugerido', 'pending'::recommendation_status_enum, $6, now())
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            datetime.now(UTC) + timedelta(days=7),
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Start recommendation: transitions pending -> in_progress
            res1 = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers=headers,
            )
            assert res1.status_code == 200, res1.text
            data1 = res1.json()
            assert data1["status"] == "in_progress"
            assert data1["already_started"] is False
            assert data1["started_at"] is not None
            assert data1["requires_quiz"] is True
            assert data1["linked_activity_id"] == str(ctx["activity_id"])
            started_at_1 = data1["started_at"]

            # 2. Idempotent repeat of /start
            res2 = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers=headers,
            )
            assert res2.status_code == 200
            data2 = res2.json()
            assert data2["status"] == "in_progress"
            assert data2["already_started"] is True
            assert data2["started_at"] == started_at_1

            # 3. Terminal state rejection: mark completed in DB and try to /start
            await db_conn.execute(
                "UPDATE recommendations SET status = 'completed'::recommendation_status_enum, completed_at = now() WHERE id = $1",
                rec_id,
            )
            res_term = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers=headers,
            )
            assert res_term.status_code == 409
            assert res_term.json()["code"] == "RECOMMENDATION_TERMINAL_STATE"

            # 4. Student isolation: student2 trying to /start student1's recommendation
            student2_token = create_student_token(ctx["student2_id"], ctx["tenant_id"])
            res_iso = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers={"Authorization": f"Bearer {student2_token}"},
            )
            assert res_iso.status_code == 404

    @pytest.mark.asyncio
    async def test_recommendation_complete_validations(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # Case A: Recommendation requires quiz -> cannot complete via /complete
        rec_quiz_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, requires_quiz, linked_activity_id, started_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo preventivo sugerido', 'in_progress'::recommendation_status_enum, true, $6, now(), now())
            """,
            rec_quiz_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            ctx["activity_id"],
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            res_rej = await client.post(
                f"/api/v1/students/me/recommendations/{rec_quiz_id}/complete",
                headers=headers,
            )
            assert res_rej.status_code == 409
            err = res_rej.json()
            assert err["code"] == "QUIZ_REQUIRED_TO_COMPLETE"
            assert err["linked_activity_id"] == str(ctx["activity_id"])

            # Dismiss previous active recommendation to satisfy uq_recommendations_active_student_kc
            await db_conn.execute(
                "UPDATE recommendations SET status = 'dismissed'::recommendation_status_enum WHERE id = $1",
                rec_quiz_id,
            )

            # Case B: Recommendation is pending (not started)
            rec_noquiz_id = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, requires_quiz, linked_activity_id, created_at
                ) VALUES ($1, $2, $3, $4, $5, 'rule_based_fallback'::recommendation_method_enum, 'Consolidación inicial', 'pending'::recommendation_status_enum, false, null, now())
                """,
                rec_noquiz_id,
                ctx["tenant_id"],
                ctx["student1_id"],
                ctx["kc_id"],
                ctx["microcontent_id"],
            )

            res_not_started = await client.post(
                f"/api/v1/students/me/recommendations/{rec_noquiz_id}/complete",
                headers=headers,
            )
            assert res_not_started.status_code == 409
            assert res_not_started.json()["code"] == "RECOMMENDATION_NOT_STARTED"

            # Now start it
            res_start = await client.post(
                f"/api/v1/students/me/recommendations/{rec_noquiz_id}/start",
                headers=headers,
            )
            assert res_start.status_code == 200

            # Override requires_quiz to false
            await db_conn.execute(
                "UPDATE recommendations SET requires_quiz = false, linked_activity_id = null WHERE id = $1",
                rec_noquiz_id,
            )

            # Case C: in_progress with requires_quiz=false -> completed
            res_ok = await client.post(
                f"/api/v1/students/me/recommendations/{rec_noquiz_id}/complete",
                headers=headers,
            )
            assert res_ok.status_code == 200
            assert res_ok.json()["status"] == "completed"

            # Case D: Idempotent repeat
            res_idem = await client.post(
                f"/api/v1/students/me/recommendations/{rec_noquiz_id}/complete",
                headers=headers,
            )
            assert res_idem.status_code == 200

    @pytest.mark.asyncio
    async def test_rule_v10_expiration_forces_active_attempt_abandoned(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Rule V10: When a recommendation expires while a linked attempt is in_progress,
        force the attempt to 'abandoned' to free idx_quiz_attempts_active_unique."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # 1. Create recommendation in_progress
        rec_id = uuid.uuid4()
        past_expires = datetime.now(UTC) - timedelta(minutes=5)
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, requires_quiz, linked_activity_id, started_at, expires_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo preventivo sugerido', 'in_progress'::recommendation_status_enum, true, $6, now(), $7, now())
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            ctx["activity_id"],
            past_expires,
        )

        # 2. Create active attempt in_progress linked to this recommendation
        attempt_id = uuid.uuid4()
        enrollment_row = await db_conn.fetchrow(
            "SELECT id FROM enrollments WHERE student_id = $1", ctx["student1_id"]
        )
        await db_conn.execute(
            """
            INSERT INTO quiz_attempts (
                id, tenant_id, enrollment_id, activity_id, student_id,
                attempt_number, status, origin, recommendation_id, started_at
            ) VALUES ($1, $2, $3, $4, $5, 1, 'in_progress'::attempt_status_enum, 'recommendation'::learning_origin_enum, $6, now())
            """,
            attempt_id,
            ctx["tenant_id"],
            enrollment_row["id"],
            ctx["activity_id"],
            ctx["student1_id"],
            rec_id,
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 3. Call /start on expired recommendation -> triggers V10 cleanup
            res = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers=headers,
            )
            assert res.status_code == 409
            assert res.json()["code"] == "RECOMMENDATION_EXPIRED"

            # 4. Verify in DB: recommendation is 'expired' AND linked attempt is 'abandoned'
            rec_row = await db_conn.fetchrow("SELECT status::text FROM recommendations WHERE id = $1", rec_id)
            assert rec_row["status"] == "expired"

            att_row = await db_conn.fetchrow(
                "SELECT status::text, completed_at FROM quiz_attempts WHERE id = $1", attempt_id
            )
            assert att_row["status"] == "abandoned"
            assert att_row["completed_at"] is not None

            # 5. Verify that idx_quiz_attempts_active_unique is freed:
            # Student can now start a new attempt without duplicate key error
            res_new_att = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={"origin": "catalog"},
            )
            assert res_new_att.status_code == 201

    @pytest.mark.asyncio
    async def test_origin_traceability_exposures_and_attempts(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # 1. Create in_progress recommendation for student 1
        rec_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, requires_quiz, linked_activity_id, started_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo preventivo sugerido', 'in_progress'::recommendation_status_enum, true, $6, now(), now())
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            ctx["activity_id"],
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 2. Exposure with valid origin='recommendation' and recommendation_id
            res_exp = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['microcontent_id']}/exposures",
                headers=headers,
                json={
                    "duration_seconds": 120,
                    "exposure_type": "review_study",
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_exp.status_code == 201
            exp_data = res_exp.json()
            assert exp_data["origin"] == "recommendation"
            assert exp_data["recommendation_id"] == str(rec_id)

            # 3. Invalid combination: origin='recommendation' without recommendation_id -> 422
            res_bad_1 = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['microcontent_id']}/exposures",
                headers=headers,
                json={
                    "duration_seconds": 60,
                    "exposure_type": "initial_study",
                    "origin": "recommendation",
                },
            )
            assert res_bad_1.status_code == 422

            # 4. Invalid combination: origin='catalog' with recommendation_id -> 422
            res_bad_2 = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['microcontent_id']}/exposures",
                headers=headers,
                json={
                    "duration_seconds": 60,
                    "exposure_type": "catalog_browse",
                    "origin": "catalog",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_bad_2.status_code == 422

            # 5. Student 2 attempting to use Student 1's recommendation_id -> 403 Forbidden
            student2_token = create_student_token(ctx["student2_id"], ctx["tenant_id"])
            res_bad_3 = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['microcontent_id']}/exposures",
                headers={"Authorization": f"Bearer {student2_token}"},
                json={
                    "duration_seconds": 60,
                    "exposure_type": "review_study",
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_bad_3.status_code == 403

            # 6. Attempt start with origin='recommendation' and recommendation_id
            res_att = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_att.status_code == 201
            att_data = res_att.json()
            assert att_data["origin"] == "recommendation"
            assert att_data["recommendation_id"] == str(rec_id)

    @pytest.mark.asyncio
    async def test_quiz_submit_phase_a_b_transitions_recommendation(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Submit attempt transitions linked in_progress recommendation to completed
        regardless of whether score is 0% or 100% (pedagogical review contract)."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # Create in_progress recommendation
        rec_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, requires_quiz, linked_activity_id, started_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo preventivo sugerido', 'in_progress'::recommendation_status_enum, true, $6, now(), now())
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            ctx["activity_id"],
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # Start attempt linked to recommendation
            res_start = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={"origin": "recommendation", "recommendation_id": str(rec_id)},
            )
            assert res_start.status_code == 201
            attempt_id = res_start.json()["attempt_id"]

            # Submit WRONG answer (0% score)
            await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/answers",
                headers=headers,
                json={
                    "question_id": str(ctx["q_id"]),
                    "selected_option_id": str(ctx["opt_incorrect_id"]),
                    "response_time_seconds": 4.0,
                },
            )

            # Submit attempt
            res_sub = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/submit",
                headers=headers,
            )
            assert res_sub.status_code == 200
            sub_data = res_sub.json()
            assert sub_data["status"] == "completed"
            assert sub_data["evaluation"]["score"] == 0.0

            # Recommendation transition in Phase A
            assert sub_data["recommendation_transition"] is not None
            assert sub_data["recommendation_transition"]["recommendation_id"] == str(rec_id)
            assert sub_data["recommendation_transition"]["previous_status"] == "in_progress"
            assert sub_data["recommendation_transition"]["current_status"] == "completed"

            # Verify in DB: recommendation is completed even with 0% score
            rec_row = await db_conn.fetchrow(
                "SELECT status::text, completed_at FROM recommendations WHERE id = $1", rec_id
            )
            assert rec_row["status"] == "completed"
            assert rec_row["completed_at"] is not None

    @pytest.mark.asyncio
    async def test_adaptation_partial_failure_and_recovery(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Simulate Phase B failure during /submit, verify Phase A commits cleanly,
        and verify idempotent recovery via /recover-adaptation."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Start attempt
            res_start = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={"origin": "catalog"},
            )
            attempt_id = res_start.json()["attempt_id"]

            # 2. Submit correct answer
            await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/answers",
                headers=headers,
                json={
                    "question_id": str(ctx["q_id"]),
                    "selected_option_id": str(ctx["opt_correct_id"]),
                    "response_time_seconds": 3.5,
                },
            )

            # 3. Simulate Phase B failure during /submit by mocking inference service
            with patch(
                "app.prediction.inference_service.RetentionInferenceService.get_student_retention_profile",
                side_effect=TimeoutError("Simulated timeout"),
            ):
                res_sub = await client.post(
                    f"/api/v1/students/me/attempts/{attempt_id}/submit",
                    headers=headers,
                )

            # 4. Check Phase A is fully committed (200 OK, score 100%, answers preserved)
            # But adaptation shows failed & recoverable
            assert res_sub.status_code == 200
            sub_json = res_sub.json()
            assert sub_json["status"] == "completed"
            assert sub_json["evaluation"]["score"] == 100.0
            assert sub_json["adaptation"]["status"] == "failed"
            assert sub_json["adaptation"]["recoverable"] is True
            assert sub_json["adaptation"]["error_code"] == "INFERENCE_TIMEOUT"

            att_row = await db_conn.fetchrow(
                "SELECT status::text, score, adaptation_status::text, adaptation_error_code FROM quiz_attempts WHERE id = $1",
                uuid.UUID(attempt_id),
            )
            assert att_row["status"] == "completed"
            assert float(att_row["score"]) == 100.0
            assert att_row["adaptation_status"] == "failed"
            assert att_row["adaptation_error_code"] == "INFERENCE_TIMEOUT"

            # 5. Recover adaptation via /recover-adaptation
            res_rec = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/recover-adaptation",
                headers=headers,
            )
            assert res_rec.status_code == 200
            rec_data = res_rec.json()
            assert rec_data["adaptation"]["status"] == "completed"
            assert rec_data["adaptation"]["recoverable"] is False
            assert rec_data["already_completed"] is False

            # Verify in DB: adaptation_status is now completed
            att_after = await db_conn.fetchrow(
                "SELECT adaptation_status::text, adaptation_error_code FROM quiz_attempts WHERE id = $1",
                uuid.UUID(attempt_id),
            )
            assert att_after["adaptation_status"] == "completed"
            assert att_after["adaptation_error_code"] is None

            # 6. Idempotent second recovery call -> already_completed: True
            res_rec2 = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/recover-adaptation",
                headers=headers,
            )
            assert res_rec2.status_code == 200
            assert res_rec2.json()["already_completed"] is True

    @pytest.mark.asyncio
    async def test_dashboard_plan_state_precedence(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Test deterministic dashboard plan_state precedence."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # State 1: In progress recommendation
            rec1 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, started_at, created_at
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo en progreso', 'in_progress'::recommendation_status_enum, now(), now())
                """,
                rec1,
                ctx["tenant_id"],
                ctx["student1_id"],
                ctx["kc_id"],
                ctx["microcontent_id"],
            )

            res_dash1 = await client.get("/api/v1/students/me/dashboard", headers=headers)
            assert res_dash1.status_code == 200
            dash1 = res_dash1.json()
            assert dash1["plan_state"] == "active_in_progress"

            # Transition to completed -> next state should be active_recommendations or cold-start
            await db_conn.execute(
                "UPDATE recommendations SET status = 'completed'::recommendation_status_enum WHERE id = $1",
                rec1,
            )

            # Insert pending recommendation
            rec2 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, created_at
                ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo preventivo sugerido', 'pending'::recommendation_status_enum, now())
                """,
                rec2,
                ctx["tenant_id"],
                ctx["student1_id"],
                ctx["kc_id"],
                ctx["microcontent_id"],
            )

            res_dash2 = await client.get("/api/v1/students/me/dashboard", headers=headers)
            assert res_dash2.status_code == 200
            assert res_dash2.json()["plan_state"] == "active_recommendations"

    @pytest.mark.asyncio
    async def test_progress_observed_vs_predictive_separation(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Verify strict separation of observed_metrics and predictive_estimate in /progress."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.get("/api/v1/students/me/progress", headers=headers)
            assert res.status_code == 200
            data = res.json()
            assert "kc_breakdown" in data
            assert len(data["kc_breakdown"]) >= 1

            kc_item = data["kc_breakdown"][0]
            assert "observed_metrics" in kc_item
            assert "predictive_estimate" in kc_item

            obs = kc_item["observed_metrics"]
            assert "attempts_count" in obs
            assert "total_answers" in obs
            assert "correct_answers" in obs
            assert "observed_accuracy" in obs

            pred = kc_item["predictive_estimate"]
            assert "retention_band" in pred
            assert "disclaimer_code" in pred
            assert pred["disclaimer_code"] == "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"

    @pytest.mark.asyncio
    async def test_start_recommendation_unpublished_content_triggers_expiration(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """If microcontent is unpublished when /start is called, transition to expired and return 409 CONTENT_UNAVAILABLE."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # Clear existing active recommendations if any
        await db_conn.execute(
            "UPDATE recommendations SET status = 'completed'::recommendation_status_enum WHERE student_id = $1 AND status IN ('pending', 'delivered', 'in_progress')",
            ctx["student1_id"],
        )

        # Create unpublished microcontent
        unpub_micro = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO microcontents (
                id, tenant_id, knowledge_component_id, title, content_type,
                content_body, estimated_duration_seconds, created_by, is_published
            ) VALUES ($1, $2, $3, 'Ficha Inactiva', 'text_summary'::content_type_enum, '{}'::jsonb, 120, $4, false)
            """,
            unpub_micro,
            ctx["tenant_id"],
            ctx["kc_id"],
            ctx["teacher_id"],
        )

        rec_unpub = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'rule_based_fallback'::recommendation_method_enum, 'Test', 'pending'::recommendation_status_enum, now())
            """,
            rec_unpub,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            unpub_micro,
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.post(
                f"/api/v1/students/me/recommendations/{rec_unpub}/start",
                headers=headers,
            )
            assert res.status_code == 409
            assert res.json()["code"] == "CONTENT_UNAVAILABLE"

            # Verify in DB that recommendation was transitioned to expired
            status_db = await db_conn.fetchval("SELECT status::text FROM recommendations WHERE id = $1", rec_unpub)
            assert status_db == "expired"

    @pytest.mark.asyncio
    async def test_idempotency_key_preserves_origin_and_recommendation_id(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Verify that repeating start_attempt and record_exposure with idempotency_key preserves origin and recommendation_id."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # Clear existing active attempt and recommendations
        await db_conn.execute(
            "UPDATE quiz_attempts SET status = 'completed'::attempt_status_enum WHERE student_id = $1 AND status = 'in_progress'",
            ctx["student1_id"],
        )
        await db_conn.execute(
            "UPDATE recommendations SET status = 'completed'::recommendation_status_enum WHERE student_id = $1 AND status IN ('pending', 'delivered', 'in_progress')",
            ctx["student1_id"],
        )

        rec_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, requires_quiz, linked_activity_id, started_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo', 'in_progress'::recommendation_status_enum, true, $6, now(), now())
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            ctx["activity_id"],
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Test attempt idempotency
            idem_key_attempt = str(uuid.uuid4())
            res_att1 = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={
                    "idempotency_key": idem_key_attempt,
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_att1.status_code == 201
            att1 = res_att1.json()
            assert att1["origin"] == "recommendation"
            assert att1["recommendation_id"] == str(rec_id)

            # Re-call with same idempotency_key
            res_att2 = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={
                    "idempotency_key": idem_key_attempt,
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_att2.status_code == 201
            att2 = res_att2.json()
            assert att2["attempt_id"] == att1["attempt_id"]
            assert att2["origin"] == "recommendation"
            assert att2["recommendation_id"] == str(rec_id)

            # 2. Test exposure idempotency
            idem_key_exp = str(uuid.uuid4())
            res_exp1 = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['microcontent_id']}/exposures",
                headers=headers,
                json={
                    "duration_seconds": 90,
                    "exposure_type": "review_study",
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                    "idempotency_key": idem_key_exp,
                },
            )
            assert res_exp1.status_code == 201
            exp1 = res_exp1.json()
            assert exp1["origin"] == "recommendation"
            assert exp1["recommendation_id"] == str(rec_id)

            # Re-call with same idempotency_key
            res_exp2 = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['microcontent_id']}/exposures",
                headers=headers,
                json={
                    "duration_seconds": 90,
                    "exposure_type": "review_study",
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                    "idempotency_key": idem_key_exp,
                },
            )
            assert res_exp2.status_code == 201
            exp2 = res_exp2.json()
            assert exp2["event_id"] == exp1["event_id"]
            assert exp2["origin"] == "recommendation"
            assert exp2["recommendation_id"] == str(rec_id)

    @pytest.mark.asyncio
    async def test_quiz_submit_100_percent_score_transitions_recommendation(
        self, db_conn: asyncpg.Connection, r3_env: dict
    ):
        """Submit attempt with 100% score transitions linked in_progress recommendation to completed."""
        ctx = r3_env
        student_token = create_student_token(ctx["student1_id"], ctx["tenant_id"])
        headers = {"Authorization": f"Bearer {student_token}"}

        # Clear existing active attempt if any
        await db_conn.execute(
            "UPDATE quiz_attempts SET status = 'completed'::attempt_status_enum WHERE student_id = $1 AND status = 'in_progress'",
            ctx["student1_id"],
        )
        # Clear existing active recommendations if any
        await db_conn.execute(
            "UPDATE recommendations SET status = 'completed'::recommendation_status_enum WHERE student_id = $1 AND status IN ('pending', 'delivered', 'in_progress')",
            ctx["student1_id"],
        )

        rec_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, requires_quiz, linked_activity_id, started_at, created_at
            ) VALUES ($1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum, 'Refuerzo 100%', 'in_progress'::recommendation_status_enum, true, $6, now(), now())
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student1_id"],
            ctx["kc_id"],
            ctx["microcontent_id"],
            ctx["activity_id"],
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            res_start = await client.post(
                f"/api/v1/students/me/activities/{ctx['activity_id']}/attempts",
                headers=headers,
                json={"origin": "recommendation", "recommendation_id": str(rec_id)},
            )
            assert res_start.status_code == 201
            attempt_id = res_start.json()["attempt_id"]

            # Submit CORRECT answer (100% score)
            await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/answers",
                headers=headers,
                json={
                    "question_id": str(ctx["q_id"]),
                    "selected_option_id": str(ctx["opt_correct_id"]),
                    "response_time_seconds": 2.0,
                },
            )

            res_sub = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/submit",
                headers=headers,
            )
            assert res_sub.status_code == 200
            sub_data = res_sub.json()
            assert sub_data["status"] == "completed"
            assert sub_data["evaluation"]["score"] == 100.0
            assert sub_data["recommendation_transition"] is not None
            assert sub_data["recommendation_transition"]["recommendation_id"] == str(rec_id)
            assert sub_data["recommendation_transition"]["current_status"] == "completed"

            # Check DB
            rec_status = await db_conn.fetchval("SELECT status::text FROM recommendations WHERE id = $1", rec_id)
            assert rec_status == "completed"
