"""R3.6 End-to-End Validation, Failure Recovery, Traceability Audit & Pilot Readiness Suite.

Validates against live PostgreSQL + ASGI FastAPI application:
A. Sequential Student -> Adaptive Engine -> Teacher E2E journey:
   1. Pure dashboard read (`GET /students/me/dashboard`) without mutating DB state.
   2. Idempotent recommendation start (`POST .../start`).
   3. Append-only microcontent exposure (`POST .../exposures`, `origin='recommendation'`).
   4. Sanitized student quiz view (`GET /students/me/activities/{id}` leaks zero answers/explanations).
   5. Idempotent quiz attempt creation & resumption (`POST .../attempts`).
   6. Append-only answer submission (`POST .../answers` with `idempotency_key`).
   7. Two-phase attempt submission (`POST .../submit`, Phase A commit + Phase B adaptation).
   8. Results feedback unlock, updated dashboard, and observed-vs-predictive progress separation.
   9. Authorized teacher telemetry (`dashboard`, `students`, `students/{id}`, `reports`) with
      explicit sample-size rigor and zero minor PII.
B. Explicit state machine, 8-state `plan_state` precedence, non-blocking 24h cooldown vs
   voluntary catalog exploration, abandonment + clean resume, V10 expiration, and concurrent
   Phase B recovery under `pg_advisory_xact_lock`.
C. Direct SQL traceability & immutability audit reconstructing the full chain
   `recommendations -> content_exposure_events / quiz_attempts -> answer_events -> student_knowledge_states -> predictions`.
D. Technical pool configuration hygiene (`DB_POOL_MAX_SIZE >= 2` for advisory lock + Phase B).
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import patch

import asyncpg
import httpx
import jwt
import pytest

from app.content_generation.infrastructure.database import resolve_pool_configuration
from app.core.config import settings
from app.main import app

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@127.0.0.1:5432/plataformamicro_test",
)

FORBIDDEN_PII_KEYS = frozenset(
    {
        "email",
        "email_address",
        "phone",
        "phone_number",
        "telephone",
        "address",
        "street_address",
        "password",
        "encrypted_password",
        "avatar_url",
    }
)


def create_signed_jwt(user_id: uuid.UUID, email: str) -> str:
    """Create a Supabase-compatible JWT; role and tenant are resolved authoritatively from DB."""
    now = datetime.now(UTC)
    payload = {
        "iss": "http://127.0.0.1:54321/auth/v1",
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "aud": "authenticated",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=2)).timestamp()),
    }
    return jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")


def assert_no_forbidden_pii(payload: Any, forbidden_strings: list[str]) -> None:
    """Verify recursively that no forbidden PII keys or student contact strings appear."""
    if isinstance(payload, dict):
        for key, value in payload.items():
            assert str(key).lower() not in FORBIDDEN_PII_KEYS, (
                f"Forbidden PII key '{key}' exposed in response"
            )
            assert_no_forbidden_pii(value, forbidden_strings)
    elif isinstance(payload, list):
        for item in payload:
            assert_no_forbidden_pii(item, forbidden_strings)
    elif isinstance(payload, str):
        lowered = payload.lower()
        for item in forbidden_strings:
            if item and item.lower() in lowered:
                raise AssertionError(f"Sensitive PII string '{item}' leaked in payload")


@pytest.fixture(autouse=True)
async def setup_app_db_pool():
    """Initialize global FastAPI asyncpg pool for tests cleanly."""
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
async def r36_env(db_conn: asyncpg.Connection):
    """Create an isolated multi-tenant environment with strictly pseudonymized fixtures."""
    suffix = uuid.uuid4().hex[:8]
    tenant_id = uuid.uuid4()
    other_tenant_id = uuid.uuid4()

    await db_conn.execute(
        "INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3), ($4, $5, $6)",
        tenant_id,
        f"Piloto Controlado {suffix}",
        f"pilot-r36-{suffix}",
        other_tenant_id,
        f"Otro Colegio {suffix}",
        f"other-r36-{suffix}",
    )

    teacher_a_id = uuid.uuid4()
    teacher_b_id = uuid.uuid4()
    teacher_other_tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()

    student_email = f"stu-{suffix}@example.invalid"
    teacher_a_email = f"doc-a-{suffix}@example.invalid"
    teacher_b_email = f"doc-b-{suffix}@example.invalid"
    teacher_c_email = f"doc-c-{suffix}@example.invalid"

    await db_conn.execute(
        "INSERT INTO auth.users (id, email) VALUES ($1, $2), ($3, $4), ($5, $6), ($7, $8)",
        teacher_a_id,
        teacher_a_email,
        teacher_b_id,
        teacher_b_email,
        teacher_other_tenant_id,
        teacher_c_email,
        student_id,
        student_email,
    )

    await db_conn.execute(
        """
        INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES
            ($1, $2, 'Docente Seccion A', 'teacher'::user_role, NULL),
            ($3, $2, 'Docente Seccion B', 'teacher'::user_role, NULL),
            ($4, $5, 'Docente Externo', 'teacher'::user_role, NULL),
            ($6, $2, 'Participante Pseudo 01', 'student'::user_role, $7)
        """,
        teacher_a_id,
        tenant_id,
        teacher_b_id,
        teacher_other_tenant_id,
        other_tenant_id,
        student_id,
        f"EST-R36-{suffix}",
    )

    course_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO courses (id, tenant_id, code, name, description, is_active)
        VALUES ($1, $2, $3, 'Asignatura Piloto Agnostica', 'Curso 5to Secundaria', true)
        """,
        course_id,
        tenant_id,
        f"BIO-{suffix[:4].upper()}",
    )

    section_a_id = uuid.uuid4()
    section_b_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES
            ($1, $2, $3, $4, '5to Seccion A'),
            ($5, $2, $3, $6, '5to Seccion B')
        """,
        section_a_id,
        tenant_id,
        course_id,
        teacher_a_id,
        section_b_id,
        teacher_b_id,
    )

    enrollment_id = uuid.uuid4()
    pseudo_uuid = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo)
        VALUES ($1, $2, $3, $4, $5)
        """,
        enrollment_id,
        tenant_id,
        student_id,
        section_a_id,
        pseudo_uuid,
    )

    unit_id = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES ($1, $2, $3, 'Unidad Integracion', 1)",
        unit_id,
        tenant_id,
        course_id,
    )

    kc1_id = uuid.uuid4()
    kc2_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO knowledge_components (id, tenant_id, unit_id, name, description, difficulty_prior) VALUES
            ($1, $2, $3, 'Concepto Dinamica Molecular', 'Primer componente', 0.450),
            ($4, $2, $3, 'Concepto Equilibrio Quimico', 'Segundo componente', 0.550)
        """,
        kc1_id,
        tenant_id,
        unit_id,
        kc2_id,
    )

    mc1_id = uuid.uuid4()
    mc2_id = uuid.uuid4()
    mc_body = {
        "summary": "Ficha conceptual de repaso controlado.",
        "sections": [
            {"id": 1, "navTitle": "Fundamento", "heading": "Idea principal", "durationMinutes": 3}
        ],
    }
    await db_conn.execute(
        """
        INSERT INTO microcontents (
            id, tenant_id, knowledge_component_id, title, content_type,
            content_body, is_published, estimated_duration_seconds, created_by
        ) VALUES
            ($1, $2, $3, 'Microleccion 1: Dinamica', 'text_summary'::content_type_enum, $4::jsonb, true, 180, $5),
            ($6, $2, $7, 'Microleccion 2: Equilibrio', 'text_summary'::content_type_enum, $4::jsonb, true, 180, $5)
        """,
        mc1_id,
        tenant_id,
        kc1_id,
        json.dumps(mc_body),
        teacher_a_id,
        mc2_id,
        kc2_id,
    )

    q1_id = uuid.uuid4()
    q2_id = uuid.uuid4()
    q3_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO questions (
            id, tenant_id, knowledge_component_id, question_text, explanation, difficulty, created_by, is_active
        ) VALUES
            ($1, $2, $3, 'Pregunta Q1 sobre dinamica', 'Explicacion secreta Q1.', 0.400, $4, true),
            ($5, $2, $3, 'Pregunta Q2 sobre dinamica', 'Explicacion secreta Q2.', 0.500, $4, true),
            ($6, $2, $7, 'Pregunta Q3 sobre equilibrio', 'Explicacion secreta Q3.', 0.550, $4, true)
        """,
        q1_id,
        tenant_id,
        kc1_id,
        teacher_a_id,
        q2_id,
        q3_id,
        kc2_id,
    )

    q1_ok, q1_bad = uuid.uuid4(), uuid.uuid4()
    q2_ok, q2_bad = uuid.uuid4(), uuid.uuid4()
    q3_ok, q3_bad = uuid.uuid4(), uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO question_options (id, question_id, option_text, is_correct, order_index) VALUES
            ($1, $2, 'Q1 correcta', true, 1),
            ($3, $2, 'Q1 distractor', false, 2),
            ($4, $5, 'Q2 correcta', true, 1),
            ($6, $5, 'Q2 distractor', false, 2),
            ($7, $8, 'Q3 correcta', true, 1),
            ($9, $8, 'Q3 distractor', false, 2)
        """,
        q1_ok,
        q1_id,
        q1_bad,
        q2_ok,
        q2_id,
        q2_bad,
        q3_ok,
        q3_id,
        q3_bad,
    )

    practice_activity_id = uuid.uuid4()
    catalog_activity_id = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO activities (
            id, tenant_id, course_id, title, activity_type,
            feedback_policy, max_attempts, is_active, status, created_by
        ) VALUES
            ($1, $2, $3, 'Practica Adaptativa KC1', 'practice'::activity_type_enum, 'immediate_with_explanation'::feedback_policy_enum, 5, true, 'published', $4),
            ($5, $2, $3, 'Practica Catalogo KC2', 'practice'::activity_type_enum, 'immediate_with_explanation'::feedback_policy_enum, 5, true, 'published', $4)
        """,
        practice_activity_id,
        tenant_id,
        course_id,
        teacher_a_id,
        catalog_activity_id,
    )

    await db_conn.execute(
        """
        INSERT INTO activity_sections (activity_id, section_id, tenant_id) VALUES
            ($1, $2, $3),
            ($4, $2, $3)
        """,
        practice_activity_id,
        section_a_id,
        tenant_id,
        catalog_activity_id,
    )

    await db_conn.execute(
        """
        INSERT INTO activity_questions (activity_id, question_id, order_index) VALUES
            ($1, $2, 1),
            ($1, $3, 2),
            ($4, $5, 1)
        """,
        practice_activity_id,
        q1_id,
        q2_id,
        catalog_activity_id,
        q3_id,
    )

    return {
        "tenant_id": tenant_id,
        "other_tenant_id": other_tenant_id,
        "teacher_a_id": teacher_a_id,
        "teacher_b_id": teacher_b_id,
        "teacher_other_tenant_id": teacher_other_tenant_id,
        "student_id": student_id,
        "student_email": student_email,
        "teacher_a_email": teacher_a_email,
        "teacher_b_email": teacher_b_email,
        "teacher_c_email": teacher_c_email,
        "student_token": create_signed_jwt(student_id, student_email),
        "teacher_a_token": create_signed_jwt(teacher_a_id, teacher_a_email),
        "teacher_b_token": create_signed_jwt(teacher_b_id, teacher_b_email),
        "teacher_c_token": create_signed_jwt(teacher_other_tenant_id, teacher_c_email),
        "course_id": course_id,
        "section_a_id": section_a_id,
        "section_b_id": section_b_id,
        "enrollment_id": enrollment_id,
        "student_id_pseudo": pseudo_uuid,
        "kc1_id": kc1_id,
        "kc2_id": kc2_id,
        "mc1_id": mc1_id,
        "mc2_id": mc2_id,
        "q1_id": q1_id,
        "q1_ok": q1_ok,
        "q1_bad": q1_bad,
        "q2_id": q2_id,
        "q2_ok": q2_ok,
        "q2_bad": q2_bad,
        "q3_id": q3_id,
        "q3_ok": q3_ok,
        "practice_activity_id": practice_activity_id,
        "catalog_activity_id": catalog_activity_id,
    }


class TestR36E2EAndPilotReadiness:
    """Comprehensive R3.6 End-to-End, State Machine, Traceability & Pilot Hygiene Suite."""

    @pytest.mark.asyncio
    async def test_1_full_e2e_journey_and_sql_traceability_audit(
        self, db_conn: asyncpg.Connection, r36_env: dict[str, Any]
    ) -> None:
        """Walk through full student -> adaptive engine -> teacher lifecycle & audit DB lineage."""
        ctx = r36_env
        stu_headers = {"Authorization": f"Bearer {ctx['student_token']}"}
        doc_headers = {"Authorization": f"Bearer {ctx['teacher_a_token']}"}

        # Seed initial recommendation for KC1 (delivered)
        rec_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, policy_name, policy_version,
                scheduled_for, expires_at, created_at
            ) VALUES (
                $1, $2, $3, $4, $5,
                'predictive_model'::recommendation_method_enum,
                'Refuerzo sugerido inicial E2E',
                'delivered'::recommendation_status_enum,
                'forgetting_threshold_policy',
                'r3_6_policy_v1',
                now(),
                now() + interval '7 days',
                now()
            )
            """,
            rec_id,
            ctx["tenant_id"],
            ctx["student_id"],
            ctx["kc1_id"],
            ctx["mc1_id"],
        )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Pure dashboard read: never mutates recommendations, exposures, or attempts
            dash_before_res = await client.get(
                "/api/v1/students/me/dashboard", headers=stu_headers
            )
            assert dash_before_res.status_code == 200
            dash_before = dash_before_res.json()
            assert dash_before["plan_state"] == "active_recommendations"
            assert any(item["id"] == str(rec_id) for item in dash_before["learning_plan"])

            rec_state_after_get = await db_conn.fetchrow(
                "SELECT status::text, started_at FROM recommendations WHERE id = $1",
                rec_id,
            )
            assert rec_state_after_get["status"] == "delivered"
            assert rec_state_after_get["started_at"] is None
            assert (
                await db_conn.fetchval(
                    "SELECT COUNT(*) FROM quiz_attempts WHERE student_id = $1",
                    ctx["student_id"],
                )
                == 0
            )
            assert (
                await db_conn.fetchval(
                    "SELECT COUNT(*) FROM content_exposure_events WHERE student_id = $1",
                    ctx["student_id"],
                )
                == 0
            )

            # 2. Start recommendation (idempotent)
            res_start_1 = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers=stu_headers,
                json={"idempotency_key": str(uuid.uuid4())},
            )
            assert res_start_1.status_code == 200
            start_1 = res_start_1.json()
            assert start_1["status"] == "in_progress"
            assert start_1["requires_quiz"] is True
            assert start_1["linked_activity_id"] == str(ctx["practice_activity_id"])
            assert start_1["already_started"] is False

            res_start_2 = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/start",
                headers=stu_headers,
                json={"idempotency_key": str(uuid.uuid4())},
            )
            assert res_start_2.status_code == 200
            start_2 = res_start_2.json()
            assert start_2["already_started"] is True
            assert start_2["started_at"] == start_1["started_at"]

            # 3. Record microcontent exposure with origin='recommendation' & recommendation_id
            exp_idem = str(uuid.uuid4())
            res_exp = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['mc1_id']}/exposures",
                headers=stu_headers,
                json={
                    "duration_seconds": 145.0,
                    "active_reading_seconds": 130.0,
                    "exposure_type": "review_study",
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                    "idempotency_key": exp_idem,
                },
            )
            assert res_exp.status_code == 201
            exp_data = res_exp.json()
            assert exp_data["origin"] == "recommendation"
            assert exp_data["recommendation_id"] == str(rec_id)
            assert exp_data["recommendation_completed"] is False

            # Because requires_quiz == True, /complete must fail with 409 QUIZ_REQUIRED_TO_COMPLETE
            res_premature_complete = await client.post(
                f"/api/v1/students/me/recommendations/{rec_id}/complete",
                headers=stu_headers,
            )
            assert res_premature_complete.status_code == 409

            # 4. Student quiz detail MUST NOT leak is_correct or explanations before completion
            res_act = await client.get(
                f"/api/v1/students/me/activities/{ctx['practice_activity_id']}",
                headers=stu_headers,
            )
            assert res_act.status_code == 200
            act_json = res_act.json()
            assert len(act_json["questions"]) == 2
            for q in act_json["questions"]:
                assert "explanation" not in q
                assert "misconception_explanation" not in q
                for opt in q["options"]:
                    assert "is_correct" not in opt

            # 5. Start quiz attempt idempotently propagating origin='recommendation' & recommendation_id
            att_idem = str(uuid.uuid4())
            res_att_1 = await client.post(
                f"/api/v1/students/me/activities/{ctx['practice_activity_id']}/attempts",
                headers=stu_headers,
                json={
                    "idempotency_key": att_idem,
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_att_1.status_code == 201
            attempt_id = res_att_1.json()["attempt_id"]

            res_att_2 = await client.post(
                f"/api/v1/students/me/activities/{ctx['practice_activity_id']}/attempts",
                headers=stu_headers,
                json={
                    "idempotency_key": att_idem,
                    "origin": "recommendation",
                    "recommendation_id": str(rec_id),
                },
            )
            assert res_att_2.status_code in (200, 201)
            assert res_att_2.json()["attempt_id"] == attempt_id

            # Verify client cannot inject server-owned predictive/policy fields on /exposures (`extra="forbid"`)
            res_exp_tamper = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['mc1_id']}/exposures",
                headers=stu_headers,
                json={
                    "duration_seconds": 30.0,
                    "exposure_type": "review_study",
                    "origin": "catalog",
                    "model_version": "tampered_v9",
                },
            )
            assert res_exp_tamper.status_code == 422

            # 6. Submit answers Q1 (correct) and Q2 (incorrect with spoofed is_correct=True -> server MUST compute False)
            q1_idem = str(uuid.uuid4())
            q2_idem = str(uuid.uuid4())
            res_ans1 = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/answers",
                headers=stu_headers,
                json={
                    "question_id": str(ctx["q1_id"]),
                    "selected_option_id": str(ctx["q1_ok"]),
                    "response_time_seconds": 6.2,
                    "idempotency_key": q1_idem,
                },
            )
            assert res_ans1.status_code == 201
            res_ans1_dup = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/answers",
                headers=stu_headers,
                json={
                    "question_id": str(ctx["q1_id"]),
                    "selected_option_id": str(ctx["q1_ok"]),
                    "response_time_seconds": 6.2,
                    "idempotency_key": q1_idem,
                },
            )
            assert res_ans1_dup.status_code == 201
            assert res_ans1_dup.json()["event_id"] == res_ans1.json()["event_id"]

            res_ans2 = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/answers",
                headers=stu_headers,
                json={
                    "question_id": str(ctx["q2_id"]),
                    "selected_option_id": str(ctx["q2_bad"]),
                    "response_time_seconds": 8.4,
                    "idempotency_key": q2_idem,
                    "is_correct": True,
                },
            )
            assert res_ans2.status_code == 201
            assert (
                await db_conn.fetchval(
                    "SELECT is_correct FROM public.answer_events WHERE id = $1",
                    uuid.UUID(res_ans2.json()["event_id"]),
                )
                is False
            )

            # 7. Submit attempt -> Phase A score 50.0, rec completed, Phase B updates states
            res_sub = await client.post(
                f"/api/v1/students/me/attempts/{attempt_id}/submit",
                headers=stu_headers,
            )
            assert res_sub.status_code == 200
            sub_json = res_sub.json()
            assert sub_json["status"] == "completed"
            assert sub_json["evaluation"]["score"] == 50.0
            assert sub_json["evaluation"]["correct_answers"] == 1
            assert sub_json["evaluation"]["total_questions"] == 2
            assert sub_json["recommendation_transition"]["recommendation_id"] == str(rec_id)
            assert sub_json["recommendation_transition"]["previous_status"] == "in_progress"
            assert sub_json["recommendation_transition"]["current_status"] == "completed"
            assert sub_json["adaptation"]["status"] == "completed"
            assert sub_json["adaptation"]["recoverable"] is False

            # 8. Post-submit results, updated dashboard, and /progress separation
            res_results = await client.get(
                f"/api/v1/students/me/attempts/{attempt_id}/results",
                headers=stu_headers,
            )
            assert res_results.status_code == 200
            results_json = res_results.json()
            assert results_json["score"] == 50.0
            assert len(results_json["questions"]) == 2
            assert all("is_correct" in qr for qr in results_json["questions"])

            res_dash_after = await client.get(
                "/api/v1/students/me/dashboard", headers=stu_headers
            )
            assert res_dash_after.status_code == 200
            dash_after = res_dash_after.json()
            assert all(
                item["id"] != str(rec_id) or item["status"] == "completed"
                for item in dash_after["learning_plan"]
            )

            res_progress = await client.get(
                "/api/v1/students/me/progress", headers=stu_headers
            )
            assert res_progress.status_code == 200
            progress_json = res_progress.json()
            kc1_prog = next(
                k for k in progress_json["kc_breakdown"] if k["kc_id"] == str(ctx["kc1_id"])
            )
            assert kc1_prog["observed_metrics"]["attempts_count"] == 1
            assert kc1_prog["observed_metrics"]["total_answers"] == 2
            assert kc1_prog["observed_metrics"]["correct_answers"] == 1
            assert kc1_prog["observed_metrics"]["observed_accuracy"] == pytest.approx(0.5)
            assert (
                kc1_prog["predictive_estimate"]["disclaimer_code"]
                == "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"
            )

            # Execute voluntary catalog flow too (`origin='catalog'`, `recommendation_id=None`)
            res_cat_exp = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['mc2_id']}/exposures",
                headers=stu_headers,
                json={
                    "duration_seconds": 60.0,
                    "exposure_type": "initial_study",
                    "origin": "catalog",
                    "recommendation_id": None,
                },
            )
            assert res_cat_exp.status_code == 201
            res_cat_att = await client.post(
                f"/api/v1/students/me/activities/{ctx['catalog_activity_id']}/attempts",
                headers=stu_headers,
                json={"origin": "catalog", "recommendation_id": None},
            )
            assert res_cat_att.status_code == 201
            cat_attempt_id = res_cat_att.json()["attempt_id"]
            await client.post(
                f"/api/v1/students/me/attempts/{cat_attempt_id}/answers",
                headers=stu_headers,
                json={
                    "question_id": str(ctx["q3_id"]),
                    "selected_option_id": str(ctx["q3_ok"]),
                    "response_time_seconds": 3.0,
                },
            )
            res_cat_sub = await client.post(
                f"/api/v1/students/me/attempts/{cat_attempt_id}/submit",
                headers=stu_headers,
            )
            assert res_cat_sub.status_code == 200
            assert res_cat_sub.json()["evaluation"]["score"] == 100.0

            # 9. Authorized teacher views reflect exact student events + rigor + zero PII
            res_tdash = await client.get("/api/v1/teacher/dashboard", headers=doc_headers)
            assert res_tdash.status_code == 200
            tdash = res_tdash.json()
            assert tdash["sample_size_students"] == 1
            assert tdash["sample_size_events"] == 3
            assert tdash["low_sample_warning"] is True
            assert tdash["period_start"] is not None
            assert tdash["period_end"] is not None
            assert tdash["adaptive_cycle"]["recommendations_by_status"]["completed"] >= 1
            assert_no_forbidden_pii(tdash, [ctx["student_email"], ctx["teacher_a_email"]])

            res_tstudents = await client.get("/api/v1/teacher/students", headers=doc_headers)
            assert res_tstudents.status_code == 200
            tstudents = res_tstudents.json()
            assert len(tstudents) == 1
            assert tstudents[0]["student_id"] == str(ctx["student_id"])
            assert tstudents[0]["sample_size_events"] == 3
            assert tstudents[0]["low_sample_warning"] is True
            assert_no_forbidden_pii(tstudents, [ctx["student_email"]])

            res_tdetail = await client.get(
                f"/api/v1/teacher/students/{ctx['student_id']}?section_id={ctx['section_a_id']}",
                headers=doc_headers,
            )
            assert res_tdetail.status_code == 200
            tdetail = res_tdetail.json()
            assert tdetail["student_id"] == str(ctx["student_id"])
            assert tdetail["observed_summary"]["total_answers"] == 3
            assert tdetail["observed_summary"]["correct_answers"] == 2
            assert_no_forbidden_pii(tdetail, [ctx["student_email"]])
            for rec_item in tdetail["recommendations"]:
                assert "decision_reason" not in rec_item

            res_treports = await client.get("/api/v1/teacher/reports", headers=doc_headers)
            assert res_treports.status_code == 200
            treports = res_treports.json()
            assert treports["sample_size_students"] == 1
            assert treports["sample_size_events"] == 3
            assert treports["low_sample_warning"] is True
            assert len(treports["top_error_questions"]) >= 1
            assert_no_forbidden_pii(treports, [ctx["student_email"]])

        # =====================================================================
        # C. Direct SQL Experimental Traceability & Immutability Audit
        # =====================================================================
        chain_row = await db_conn.fetchrow(
            """
            SELECT r.id AS rec_id,
                   r.status::text AS rec_status,
                   r.policy_name,
                   r.policy_version,
                   r.selection_method::text AS selection_method,
                   r.decision_reason,
                   r.created_at AS rec_created_at,
                   r.started_at AS rec_started_at,
                   r.completed_at AS rec_completed_at,
                   qa.id AS attempt_id,
                   qa.origin::text AS attempt_origin,
                   qa.recommendation_id AS attempt_rec_id,
                   qa.started_at AS attempt_started_at,
                   qa.completed_at AS attempt_completed_at,
                   qa.adaptation_status::text AS adaptation_status,
                   cee.id AS exposure_id,
                   cee.origin::text AS exposure_origin,
                   cee.recommendation_id AS exposure_rec_id,
                   sks.p_mastery,
                   sks.total_interactions,
                   COUNT(ae.id)::int AS answer_events_count
            FROM public.recommendations r
            JOIN public.content_exposure_events cee
              ON cee.recommendation_id = r.id
            JOIN public.quiz_attempts qa
              ON qa.recommendation_id = r.id
            JOIN public.answer_events ae
              ON ae.attempt_id = qa.id
            JOIN public.student_knowledge_states sks
              ON sks.student_id = r.student_id
             AND sks.knowledge_component_id = r.knowledge_component_id
            WHERE r.id = $1
            GROUP BY r.id, qa.id, cee.id, sks.id
            """,
            rec_id,
        )
        assert chain_row is not None
        assert chain_row["rec_status"] == "completed"
        assert chain_row["attempt_origin"] == "recommendation"
        assert chain_row["attempt_rec_id"] == rec_id
        assert chain_row["exposure_origin"] == "recommendation"
        assert chain_row["exposure_rec_id"] == rec_id
        assert chain_row["adaptation_status"] == "completed"
        assert chain_row["answer_events_count"] == 2
        assert chain_row["total_interactions"] >= 2
        assert chain_row["policy_name"] == "forgetting_threshold_policy"
        assert chain_row["policy_version"] == "r3_6_policy_v1"
        assert chain_row["selection_method"] == "predictive_model"
        assert bool(chain_row["decision_reason"])
        assert chain_row["rec_created_at"] <= chain_row["rec_started_at"] <= chain_row["rec_completed_at"]
        assert chain_row["attempt_started_at"] <= chain_row["attempt_completed_at"]

        # Catalog activity & exposure traceability must have recommendation_id IS NULL
        cat_rows = await db_conn.fetchrow(
            """
            SELECT qa.origin::text AS attempt_origin,
                   qa.recommendation_id AS attempt_rec_id,
                   cee.origin::text AS exposure_origin,
                   cee.recommendation_id AS exposure_rec_id
            FROM public.quiz_attempts qa
            JOIN public.content_exposure_events cee
              ON cee.student_id = qa.student_id AND cee.origin = 'catalog'
            WHERE qa.id = $1
            """,
            uuid.UUID(cat_attempt_id),
        )
        assert cat_rows is not None
        assert cat_rows["attempt_origin"] == "catalog"
        assert cat_rows["attempt_rec_id"] is None
        assert cat_rows["exposure_origin"] == "catalog"
        assert cat_rows["exposure_rec_id"] is None

        # Predictions table lineage (model_version nullable if no historical empirical version linked)
        pred_row = await db_conn.fetchrow(
            """
            SELECT p.id, p.model_version_id, mv.version AS model_version
            FROM public.predictions p
            LEFT JOIN public.model_versions mv ON mv.id = p.model_version_id
            WHERE p.student_id = $1 AND p.knowledge_component_id = $2
            ORDER BY p.created_at DESC
            LIMIT 1
            """,
            ctx["student_id"],
            ctx["kc1_id"],
        )
        assert pred_row is not None

        # Zero cross-student / cross-tenant leaks in event tables
        foreign_events = await db_conn.fetchval(
            """
            SELECT COUNT(*) FROM public.answer_events
            WHERE tenant_id = $1 AND student_id <> $2
            """,
            ctx["tenant_id"],
            ctx["student_id"],
        )
        assert foreign_events == 0

        # Append-only immutability verification on newly inserted rows
        ae_id = await db_conn.fetchval(
            "SELECT id FROM public.answer_events WHERE student_id = $1 LIMIT 1",
            ctx["student_id"],
        )
        with pytest.raises(asyncpg.PostgresError):
            await db_conn.execute(
                "UPDATE public.answer_events SET is_correct = NOT is_correct WHERE id = $1",
                ae_id,
            )
        with pytest.raises(asyncpg.PostgresError):
            await db_conn.execute(
                "DELETE FROM public.answer_events WHERE id = $1",
                ae_id,
            )
        with pytest.raises(asyncpg.PostgresError):
            await db_conn.execute(
                "DELETE FROM public.content_exposure_events WHERE id = $1",
                chain_row["exposure_id"],
            )

    @pytest.mark.asyncio
    async def test_2_all_8_plan_states_and_nonblocking_cooldown(
        self, db_conn: asyncpg.Connection, r36_env: dict[str, Any]
    ) -> None:
        """Deterministically verify all 8 plan_state values and non-blocking 24h cooldown."""
        ctx = r36_env
        stu_headers = {"Authorization": f"Bearer {ctx['student_token']}"}

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # --- State 6: cold_start_teacher_path (0 answers, non-diagnostic teacher activity assigned) ---
            res_6 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_6.status_code == 200
            d6 = res_6.json()
            assert d6["plan_state"] == "cold_start_teacher_path"
            assert d6["cold_start_context"]["initial_microcontent_id"] == str(ctx["mc1_id"])
            assert d6["cold_start_context"]["initial_microcontent_title"] == "Microleccion 1: Dinamica"

            # --- State 5: cold_start_diagnostic (0 answers, published diagnostic activity assigned) ---
            diag_act_id = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO activities (
                    id, tenant_id, course_id, title, activity_type,
                    feedback_policy, max_attempts, is_active, status, created_by
                ) VALUES ($1, $2, $3, 'Diagnostico Inicial', 'diagnostic'::activity_type_enum, 'upon_completion'::feedback_policy_enum, 1, true, 'published', $4)
                """,
                diag_act_id,
                ctx["tenant_id"],
                ctx["course_id"],
                ctx["teacher_a_id"],
            )
            await db_conn.execute(
                "INSERT INTO activity_sections (activity_id, section_id, tenant_id) VALUES ($1, $2, $3)",
                diag_act_id,
                ctx["section_a_id"],
                ctx["tenant_id"],
            )
            res_5 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_5.status_code == 200
            assert res_5.json()["plan_state"] == "cold_start_diagnostic"
            assert res_5.json()["cold_start_context"]["diagnostic_activity_id"] == str(diag_act_id)

            # Unpublish all teacher activities -> State 7: cold_start_catalog (published microcontent exists)
            await db_conn.execute(
                "UPDATE activities SET is_active = false WHERE tenant_id = $1",
                ctx["tenant_id"],
            )
            res_7 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_7.status_code == 200
            assert res_7.json()["plan_state"] == "cold_start_catalog"

            # Unpublish microcontents too -> State 8: no_content_available
            await db_conn.execute(
                "UPDATE microcontents SET is_published = false WHERE tenant_id = $1",
                ctx["tenant_id"],
            )
            res_8 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_8.status_code == 200
            assert res_8.json()["plan_state"] == "no_content_available"

            # Restore published content/activities for States 1..4
            await db_conn.execute(
                "UPDATE activities SET is_active = true WHERE id IN ($1, $2)",
                ctx["practice_activity_id"],
                ctx["catalog_activity_id"],
            )
            await db_conn.execute(
                "UPDATE microcontents SET is_published = true WHERE tenant_id = $1",
                ctx["tenant_id"],
            )

            # Seed one observed answer_event + high mastery state so student has real history
            seed_att = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO quiz_attempts (
                    id, tenant_id, enrollment_id, activity_id, student_id,
                    attempt_number, status, score, correct_answers, total_questions,
                    origin, started_at, completed_at, adaptation_status
                ) VALUES (
                    $1, $2, $3, $4, $5, 1, 'completed'::attempt_status_enum, 100.0, 1, 1,
                    'catalog'::learning_origin_enum, now() - interval '2 days', now() - interval '2 days',
                    'completed'::adaptation_status_enum
                )
                """,
                seed_att,
                ctx["tenant_id"],
                ctx["enrollment_id"],
                ctx["practice_activity_id"],
                ctx["student_id"],
            )
            await db_conn.execute(
                """
                INSERT INTO answer_events (
                    tenant_id, student_id, attempt_id,
                    question_id, knowledge_component_id, selected_option_id,
                    is_correct, attempt_number, response_time_seconds,
                    idempotency_key, event_timestamp
                ) VALUES ($1, $2, $3, $4, $5, $6, true, 1, 4.0, $7, now() - interval '2 days')
                """,
                ctx["tenant_id"],
                ctx["student_id"],
                seed_att,
                ctx["q1_id"],
                ctx["kc1_id"],
                ctx["q1_ok"],
                uuid.uuid4(),
            )

            # --- State 4: all_up_to_date (history exists, no pending/cooldown recommendations) ---
            res_4 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_4.status_code == 200
            assert res_4.json()["plan_state"] == "all_up_to_date"

            # --- State 3: cooldown_all_active (completed recommendation with future cooldown_until) ---
            rec_cool_id = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, requires_quiz,
                    cooldown_until, completed_at, created_at
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    'predictive_model'::recommendation_method_enum,
                    'Cooldown activo',
                    'completed'::recommendation_status_enum,
                    false,
                    now() + interval '18 hours',
                    now() - interval '6 hours',
                    now() - interval '6 hours'
                )
                """,
                rec_cool_id,
                ctx["tenant_id"],
                ctx["student_id"],
                ctx["kc1_id"],
                ctx["mc1_id"],
            )
            res_3 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_3.status_code == 200
            d3 = res_3.json()
            assert d3["plan_state"] == "cooldown_all_active"
            assert d3["next_review_available_at"] is not None

            # Verify cooldown does NOT expire active recommendations nor block voluntary catalog exploration
            rec_active_kc2 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, expires_at, created_at
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    'predictive_model'::recommendation_method_enum,
                    'Activa para KC2',
                    'pending'::recommendation_status_enum,
                    now() + interval '7 days',
                    now()
                )
                """,
                rec_active_kc2,
                ctx["tenant_id"],
                ctx["student_id"],
                ctx["kc2_id"],
                ctx["mc2_id"],
            )
            # Voluntary exploration via catalog succeeds during cooldown window
            res_cat = await client.post(
                f"/api/v1/students/me/microcontents/{ctx['mc1_id']}/exposures",
                headers=stu_headers,
                json={
                    "duration_seconds": 45.0,
                    "exposure_type": "initial_study",
                    "origin": "catalog",
                    "recommendation_id": None,
                },
            )
            assert res_cat.status_code == 201
            # Active recommendation for KC2 was NOT expired by cooldown or catalog exposure
            kc2_status = await db_conn.fetchval(
                "SELECT status::text FROM recommendations WHERE id = $1", rec_active_kc2
            )
            assert kc2_status == "pending"

            # --- State 2: active_recommendations ---
            res_2 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_2.status_code == 200
            assert res_2.json()["plan_state"] == "active_recommendations"

            # --- State 1: active_in_progress (highest precedence) ---
            res_start = await client.post(
                f"/api/v1/students/me/recommendations/{rec_active_kc2}/start",
                headers=stu_headers,
                json={},
            )
            assert res_start.status_code == 200
            res_1 = await client.get("/api/v1/students/me/dashboard", headers=stu_headers)
            assert res_1.status_code == 200
            assert res_1.json()["plan_state"] == "active_in_progress"

    @pytest.mark.asyncio
    async def test_3_abandonment_v10_concurrent_recovery_auth_and_pool_hygiene(
        self, db_conn: asyncpg.Connection, r36_env: dict[str, Any]
    ) -> None:
        """Verify abandonment/resume, 0% score completion, V10 expiration, concurrent recovery & RBAC."""
        ctx = r36_env
        stu_headers = {"Authorization": f"Bearer {ctx['student_token']}"}

        # Section D.1: asyncpg serverless pool must retain max_size >= 2 for lock_conn + Phase B
        assert settings.DB_POOL_MAX_SIZE >= 2
        _dsn, pool_kwargs, _mode = resolve_pool_configuration(dsn=DATABASE_URL)
        assert int(pool_kwargs["max_size"]) >= 2

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Start recommendation -> start quiz -> simulate navigation abandon -> resume cleanly
            rec_a = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, expires_at, created_at
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    'rule_based_fallback'::recommendation_method_enum,
                    'Prueba abandono y reanudacion',
                    'pending'::recommendation_status_enum,
                    now() + interval '3 days',
                    now()
                )
                """,
                rec_a,
                ctx["tenant_id"],
                ctx["student_id"],
                ctx["kc1_id"],
                ctx["mc1_id"],
            )
            res_st = await client.post(
                f"/api/v1/students/me/recommendations/{rec_a}/start",
                headers=stu_headers,
                json={},
            )
            assert res_st.status_code == 200

            res_att1 = await client.post(
                f"/api/v1/students/me/activities/{ctx['practice_activity_id']}/attempts",
                headers=stu_headers,
                json={"origin": "recommendation", "recommendation_id": str(rec_a)},
            )
            assert res_att1.status_code == 201
            att_id = res_att1.json()["attempt_id"]

            # Resume without submitting: same attempt_id returned, no duplicate recommendation/attempt
            res_resume = await client.post(
                f"/api/v1/students/me/activities/{ctx['practice_activity_id']}/attempts",
                headers=stu_headers,
                json={"origin": "recommendation", "recommendation_id": str(rec_a)},
            )
            assert res_resume.status_code in (200, 201)
            assert res_resume.json()["attempt_id"] == att_id

            # Submit with 0% score + simulated Phase B TimeoutError -> rec MUST complete, Phase B recoverable
            await client.post(
                f"/api/v1/students/me/attempts/{att_id}/answers",
                headers=stu_headers,
                json={
                    "question_id": str(ctx["q1_id"]),
                    "selected_option_id": str(ctx["q1_bad"]),
                    "response_time_seconds": 3.0,
                },
            )
            with patch(
                "app.prediction.inference_service.RetentionInferenceService.get_student_retention_profile",
                side_effect=TimeoutError("Simulated Phase B timeout"),
            ):
                res_sub_fail = await client.post(
                    f"/api/v1/students/me/attempts/{att_id}/submit",
                    headers=stu_headers,
                )
            assert res_sub_fail.status_code == 200
            sub_fail = res_sub_fail.json()
            assert sub_fail["evaluation"]["score"] == 0.0
            assert sub_fail["recommendation_transition"]["current_status"] == "completed"
            assert sub_fail["adaptation"]["status"] == "failed"
            assert sub_fail["adaptation"]["recoverable"] is True

            # Concurrent recovery under pg_advisory_xact_lock: exactly 1 completes adaptation, 1 observes already_completed
            rec_r1, rec_r2 = await asyncio.gather(
                client.post(
                    f"/api/v1/students/me/attempts/{att_id}/recover-adaptation",
                    headers=stu_headers,
                ),
                client.post(
                    f"/api/v1/students/me/attempts/{att_id}/recover-adaptation",
                    headers=stu_headers,
                ),
            )
            assert rec_r1.status_code == 200 and rec_r2.status_code == 200
            already_flags = sorted(
                [rec_r1.json()["already_completed"], rec_r2.json()["already_completed"]]
            )
            assert already_flags == [False, True]

            # Terminal state guard: calling /start on completed recommendation returns 409
            res_term = await client.post(
                f"/api/v1/students/me/recommendations/{rec_a}/start",
                headers=stu_headers,
                json={},
            )
            assert res_term.status_code == 409

            # 2. Rule V10 expiration + active attempt abandoned
            rec_exp = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, requires_quiz, linked_activity_id,
                    expires_at, started_at, created_at
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    'predictive_model'::recommendation_method_enum,
                    'Expirada V10',
                    'in_progress'::recommendation_status_enum,
                    true,
                    $6,
                    now() - interval '1 hour',
                    now() - interval '2 hours',
                    now() - interval '3 hours'
                )
                """,
                rec_exp,
                ctx["tenant_id"],
                ctx["student_id"],
                ctx["kc1_id"],
                ctx["mc1_id"],
                ctx["practice_activity_id"],
            )
            res_att_exp = await client.post(
                f"/api/v1/students/me/activities/{ctx['practice_activity_id']}/attempts",
                headers=stu_headers,
                json={"origin": "recommendation", "recommendation_id": str(rec_exp)},
            )
            assert res_att_exp.status_code == 201
            exp_att_id = uuid.UUID(res_att_exp.json()["attempt_id"])

            res_start_exp = await client.post(
                f"/api/v1/students/me/recommendations/{rec_exp}/start",
                headers=stu_headers,
                json={},
            )
            assert res_start_exp.status_code == 409
            assert (
                await db_conn.fetchval(
                    "SELECT status::text FROM recommendations WHERE id = $1", rec_exp
                )
                == "expired"
            )
            assert (
                await db_conn.fetchval(
                    "SELECT status::text FROM quiz_attempts WHERE id = $1", exp_att_id
                )
                == "abandoned"
            )

            # 3. Authorization & Multi-Tenant / Cross-Section Isolation
            assert (
                await client.get(
                    f"/api/v1/teacher/students/{ctx['student_id']}",
                    headers=stu_headers,
                )
            ).status_code == 403
            assert (
                await client.get(
                    f"/api/v1/teacher/students/{ctx['student_id']}",
                    headers={"Authorization": f"Bearer {ctx['teacher_b_token']}"},
                )
            ).status_code in (403, 404)
            assert (
                await client.get(
                    f"/api/v1/teacher/students/{ctx['student_id']}",
                    headers={"Authorization": f"Bearer {ctx['teacher_c_token']}"},
                )
            ).status_code in (403, 404)
