"""Comprehensive Integration & Security Tests for R3.5A Teacher Analytics Backend.

Covers:
1. Strict Teacher-Section & Multi-Tenant Isolation (403/404 without data leaks, student forbidden, read-only ML states)
2. PII Minimization for secondary students (zero email/phone/address exposure across payloads)
3. Sample-size rigor (0 records, < 5 students or < 15 events => low_sample_warning=True, >= 5 and >= 15 => False)
4. Observed vs Predictive Separation & Authorized Student Detail Endpoint (/teacher/students/{student_id})
5. Adaptive Cycle Tracking (pending/delivered/in_progress/completed/expired counts, top KCs, no_content_available_kcs)
6. COLD_START_TEACHER_PATH fix populating initial_microcontent_id and initial_microcontent_title
"""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import asyncpg
import httpx
import jwt
import pytest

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


def create_jwt(user_id: uuid.UUID, email: str) -> str:
    """Sign a Supabase-compatible test JWT (authoritative role/tenant resolved from profiles)."""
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


def assert_no_pii_in_payload(obj: Any, forbidden_emails: list[str]) -> None:
    """Recursively verify zero PII keys or email strings leak into JSON payloads."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            assert str(k).lower() not in FORBIDDEN_PII_KEYS, f"Forbidden PII key '{k}' found in payload"
            assert_no_pii_in_payload(v, forbidden_emails)
    elif isinstance(obj, list):
        for item in obj:
            assert_no_pii_in_payload(item, forbidden_emails)
    elif isinstance(obj, str):
        low = obj.lower()
        assert "@" not in low or not any(
            em.lower() in low for em in forbidden_emails
        ), f"Student email leaked in payload string: {obj}"
        for em in forbidden_emails:
            assert em.lower() not in low, f"Forbidden email '{em}' leaked in payload"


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
async def r35_env(db_conn: asyncpg.Connection):
    """Create isolated multi-tenant and multi-teacher school environment.

    - Tenant A:
      - Teacher A (assigned to Sec A1 in Course Shared and Sec A2 in Course Bio)
      - Teacher A_Other (assigned to Sec B1 in Course Shared — SAME course, DIFFERENT section!)
      - 6 Students enrolled under Teacher A (5 in Sec A1 + 1 in Sec A2), 1 student strictly under Teacher A_Other
      - KCs: KC1 (with published microcontent), KC2 (published microcontent), KC_NoContent (NO published microcontent)
    - Tenant B:
      - Teacher C and Student C in Course C / Sec C1
    """
    uid = uuid.uuid4().hex[:6]
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()

    await db_conn.execute(
        "INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3), ($4, $5, $6)",
        tenant_a,
        f"Colegio R35 A-{uid}",
        f"r35-a-{uid}",
        tenant_b,
        f"Colegio R35 B-{uid}",
        f"r35-b-{uid}",
    )

    teacher_a = uuid.uuid4()
    teacher_b_same_tenant = uuid.uuid4()
    teacher_other_tenant = uuid.uuid4()
    teacher_empty = uuid.uuid4()

    users_to_create = [
        (teacher_a, f"docente.a.{uid}@colegio-r35.edu.pe", tenant_a, "Prof. Elena A", "teacher", None),
        (teacher_b_same_tenant, f"docente.b.{uid}@colegio-r35.edu.pe", tenant_a, "Prof. Bruno B", "teacher", None),
        (teacher_empty, f"docente.empty.{uid}@colegio-r35.edu.pe", tenant_a, "Prof. Vacío", "teacher", None),
        (teacher_other_tenant, f"docente.c.{uid}@otro-tenant.edu.pe", tenant_b, "Prof. Carlos C", "teacher", None),
    ]

    for user_id, email, t_id, name, role, code in users_to_create:
        await db_conn.execute("INSERT INTO auth.users (id, email) VALUES ($1, $2)", user_id, email)
        await db_conn.execute(
            "INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES ($1, $2, $3, $4::user_role, $5)",
            user_id,
            t_id,
            name,
            role,
            code,
        )

    # Students under Teacher A (5 in Sec A1 + 1 extra in Sec A2) + 1 under Teacher B + 1 under Tenant B
    students_a: list[uuid.UUID] = []
    student_emails: list[str] = []
    for idx in range(6):
        s_id = uuid.uuid4()
        s_email = f"menor.r35.{idx}.{uid}@privado-colegio.edu.pe"
        students_a.append(s_id)
        student_emails.append(s_email)
        await db_conn.execute("INSERT INTO auth.users (id, email) VALUES ($1, $2)", s_id, s_email)
        await db_conn.execute(
            "INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES ($1, $2, $3, 'student'::user_role, $4)",
            s_id,
            tenant_a,
            f"Estudiante A{idx + 1}",
            f"EST-R35-{idx + 1}-{uid}",
        )

    student_b_same_tenant = uuid.uuid4()
    b_email = f"menor.b.{uid}@privado-colegio.edu.pe"
    student_emails.append(b_email)
    await db_conn.execute("INSERT INTO auth.users (id, email) VALUES ($1, $2)", student_b_same_tenant, b_email)
    await db_conn.execute(
        "INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES ($1, $2, 'Estudiante Sec Bruno', 'student'::user_role, $3)",
        student_b_same_tenant,
        tenant_a,
        f"EST-B-{uid}",
    )

    student_other_tenant = uuid.uuid4()
    c_email = f"menor.c.{uid}@otro-tenant.edu.pe"
    student_emails.append(c_email)
    await db_conn.execute("INSERT INTO auth.users (id, email) VALUES ($1, $2)", student_other_tenant, c_email)
    await db_conn.execute(
        "INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES ($1, $2, 'Estudiante Tenant B', 'student'::user_role, $3)",
        student_other_tenant,
        tenant_b,
        f"EST-C-{uid}",
    )

    # Courses: shared Course in Tenant A + separate Course only for Teacher B + Course in Tenant B
    course_shared = uuid.uuid4()
    course_only_b = uuid.uuid4()
    course_c = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO courses (id, tenant_id, code, name, is_active) VALUES
            ($1, $2, $3, 'Historia Universal 5to', true),
            ($4, $2, $5, 'Economía B', true),
            ($6, $7, $8, 'Física B', true);
        """,
        course_shared,
        tenant_a,
        f"HIST-{uid}",
        course_only_b,
        f"ECON-{uid}",
        course_c,
        tenant_b,
        f"FIS-{uid}",
    )

    sec_a1 = uuid.uuid4()
    sec_a2 = uuid.uuid4()
    sec_b_shared = uuid.uuid4()
    sec_b_only = uuid.uuid4()
    sec_c = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES
            ($1, $2, $3, $4, '5to A - Historia'),
            ($5, $2, $3, $4, '5to B - Historia'),
            ($6, $2, $3, $7, '5to C - Historia (Bruno)'),
            ($8, $2, $9, $7, '5to D - Economía (Bruno)'),
            ($10, $11, $12, $13, '5to Z - Tenant B');
        """,
        sec_a1,
        tenant_a,
        course_shared,
        teacher_a,
        sec_a2,
        sec_b_shared,
        teacher_b_same_tenant,
        sec_b_only,
        course_only_b,
        sec_c,
        tenant_b,
        course_c,
        teacher_other_tenant,
    )

    enrollments_a: list[uuid.UUID] = []
    for idx, s_id in enumerate(students_a):
        enr_id = uuid.uuid4()
        enrollments_a.append(enr_id)
        target_sec = sec_a1 if idx < 5 else sec_a2
        await db_conn.execute(
            "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5)",
            enr_id,
            tenant_a,
            s_id,
            target_sec,
            uuid.uuid4(),
        )

    enr_b = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5)",
        enr_b,
        tenant_a,
        student_b_same_tenant,
        sec_b_shared,
        uuid.uuid4(),
    )
    enr_b_only = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5)",
        enr_b_only,
        tenant_a,
        student_b_same_tenant,
        sec_b_only,
        uuid.uuid4(),
    )
    enr_c = uuid.uuid4()
    await db_conn.execute(
        "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5)",
        enr_c,
        tenant_b,
        student_other_tenant,
        sec_c,
        uuid.uuid4(),
    )

    # Curriculum Units & KCs
    unit_a1 = uuid.uuid4()
    unit_b_only = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES
            ($1, $2, $3, 'Unidad 1: Revolución Industrial', 1),
            ($4, $2, $5, 'Unidad B: Macroeconomía', 1);
        """,
        unit_a1,
        tenant_a,
        course_shared,
        unit_b_only,
        course_only_b,
    )

    kc1 = uuid.uuid4()
    kc2 = uuid.uuid4()
    kc_no_content = uuid.uuid4()
    kc_only_b = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO knowledge_components (id, tenant_id, unit_id, name, difficulty_prior, is_active) VALUES
            ($1, $2, $3, 'Causas de la Revolución Industrial', 0.45, true),
            ($4, $2, $3, 'Consecuencias Sociales del S. XIX', 0.55, true),
            ($5, $2, $3, 'Expansión Ferroviaria (Sin Ficha)', 0.60, true),
            ($6, $2, $7, 'Inflación y PIB', 0.50, true);
        """,
        kc1,
        tenant_a,
        unit_a1,
        kc2,
        kc_no_content,
        kc_only_b,
        unit_b_only,
    )

    # Published microcontents for kc1 & kc2, UNPUBLISHED draft only for kc_no_content
    mc1 = uuid.uuid4()
    mc2 = uuid.uuid4()
    mc_unpub = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO microcontents (
            id, tenant_id, knowledge_component_id, title, content_type,
            content_body, estimated_duration_seconds, created_by, is_published, created_at
        ) VALUES
            ($1, $2, $3, 'Ficha 1: Máquinas de Vapor', 'text_summary'::content_type_enum, '{"sections":[{"id":1,"heading":"Intro","body":"Contenido"}]}'::jsonb, 180, $4, true, now() - interval '2 days'),
            ($5, $2, $6, 'Ficha 2: Urbanización Obrera', 'text_summary'::content_type_enum, '{"sections":[{"id":1,"heading":"Intro","body":"Contenido"}]}'::jsonb, 240, $4, true, now() - interval '1 day'),
            ($7, $2, $8, 'Borrador No Publicado', 'text_summary'::content_type_enum, '{}'::jsonb, 180, $4, false, now());
        """,
        mc1,
        tenant_a,
        kc1,
        teacher_a,
        mc2,
        kc2,
        mc_unpub,
        kc_no_content,
    )

    # Questions (3 for shared activity across KC1 & KC2)
    questions: list[tuple[uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID]] = []
    for q_idx, (q_kc, q_text) in enumerate(
        [
            (kc1, "Pregunta Q1: Energía hidráulica y vapor"),
            (kc1, "Pregunta Q2: Industria textil británica"),
            (kc2, "Pregunta Q3: Condiciones laborales urbanas"),
        ]
    ):
        q_id = uuid.uuid4()
        opt_ok = uuid.uuid4()
        opt_bad = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO questions (id, tenant_id, knowledge_component_id, question_text, explanation, difficulty, created_by, is_active)
            VALUES ($1, $2, $3, $4, 'Explicación docente.', 0.5, $5, true);
            """,
            q_id,
            tenant_a,
            q_kc,
            q_text,
            teacher_a,
        )
        await db_conn.execute(
            """
            INSERT INTO question_options (id, question_id, option_text, is_correct, order_index)
            VALUES ($1, $2, 'Opción Correcta', true, 1), ($3, $2, 'Opción Incorrecta', false, 2);
            """,
            opt_ok,
            q_id,
            opt_bad,
        )
        questions.append((q_id, q_kc, opt_ok, opt_bad))

    # Question for Teacher B's exclusive section/course
    q_b_id = uuid.uuid4()
    opt_b_ok = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO questions (id, tenant_id, knowledge_component_id, question_text, explanation, difficulty, created_by, is_active)
        VALUES ($1, $2, $3, 'Pregunta exclusiva Bruno', 'Exp', 0.5, $4, true);
        """,
        q_b_id,
        tenant_a,
        kc_only_b,
        teacher_b_same_tenant,
    )
    await db_conn.execute(
        "INSERT INTO question_options (id, question_id, option_text, is_correct, order_index) VALUES ($1, $2, 'OK', true, 1);",
        opt_b_ok,
        q_b_id,
    )

    # Activity for Teacher A (Sec A1 & A2) + Activity strictly for Teacher B (Sec B shared)
    act_a = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO activities (
            id, tenant_id, course_id, created_by, title, activity_type, status, feedback_policy, is_active, published_at
        ) VALUES ($1, $2, $3, $4, 'Práctica Revolución Industrial', 'practice'::activity_type_enum, 'published'::activity_status_enum, 'upon_completion'::feedback_policy_enum, true, now());
        """,
        act_a,
        tenant_a,
        course_shared,
        teacher_a,
    )
    await db_conn.execute(
        "INSERT INTO activity_sections (tenant_id, activity_id, section_id) VALUES ($1, $2, $3), ($1, $2, $4);",
        tenant_a,
        act_a,
        sec_a1,
        sec_a2,
    )
    for idx, (q_id, _, _, _) in enumerate(questions, start=1):
        await db_conn.execute(
            "INSERT INTO activity_questions (activity_id, question_id, order_index) VALUES ($1, $2, $3);",
            act_a,
            q_id,
            idx,
        )

    act_b = uuid.uuid4()
    await db_conn.execute(
        """
        INSERT INTO activities (
            id, tenant_id, course_id, created_by, title, activity_type, status, feedback_policy, is_active, published_at
        ) VALUES ($1, $2, $3, $4, 'Práctica Bruno Privada', 'practice'::activity_type_enum, 'published'::activity_status_enum, 'upon_completion'::feedback_policy_enum, true, now());
        """,
        act_b,
        tenant_a,
        course_shared,
        teacher_b_same_tenant,
    )
    await db_conn.execute(
        "INSERT INTO activity_sections (tenant_id, activity_id, section_id) VALUES ($1, $2, $3);",
        tenant_a,
        act_b,
        sec_b_shared,
    )
    await db_conn.execute(
        "INSERT INTO activity_questions (activity_id, question_id, order_index) VALUES ($1, $2, 1);",
        act_b,
        q_b_id,
    )

    return {
        "uid": uid,
        "tenant_a": tenant_a,
        "tenant_b": tenant_b,
        "teacher_a": teacher_a,
        "teacher_b_same_tenant": teacher_b_same_tenant,
        "teacher_empty": teacher_empty,
        "teacher_other_tenant": teacher_other_tenant,
        "students_a": students_a,
        "student_b_same_tenant": student_b_same_tenant,
        "student_other_tenant": student_other_tenant,
        "student_emails": student_emails,
        "course_shared": course_shared,
        "course_only_b": course_only_b,
        "sec_a1": sec_a1,
        "sec_a2": sec_a2,
        "sec_b_shared": sec_b_shared,
        "sec_b_only": sec_b_only,
        "sec_c": sec_c,
        "enrollments_a": enrollments_a,
        "enr_b": enr_b,
        "kc1": kc1,
        "kc2": kc2,
        "kc_no_content": kc_no_content,
        "kc_only_b": kc_only_b,
        "mc1": mc1,
        "mc2": mc2,
        "mc_unpub": mc_unpub,
        "questions": questions,
        "q_b_id": q_b_id,
        "opt_b_ok": opt_b_ok,
        "act_a": act_a,
        "act_b": act_b,
        "tokens": {
            "teacher_a": create_jwt(teacher_a, users_to_create[0][1]),
            "teacher_b": create_jwt(teacher_b_same_tenant, users_to_create[1][1]),
            "teacher_empty": create_jwt(teacher_empty, users_to_create[2][1]),
            "teacher_c": create_jwt(teacher_other_tenant, users_to_create[3][1]),
            "student_a0": create_jwt(students_a[0], student_emails[0]),
            "student_a5": create_jwt(students_a[5], student_emails[5]),
            "student_b": create_jwt(student_b_same_tenant, b_email),
        },
    }


async def _seed_attempt_with_answers(
    conn: asyncpg.Connection,
    *,
    tenant_id: uuid.UUID,
    student_id: uuid.UUID,
    enrollment_id: uuid.UUID,
    activity_id: uuid.UUID,
    answers: list[tuple[uuid.UUID, uuid.UUID, uuid.UUID, bool]],
    event_time: datetime,
    score: float,
) -> uuid.UUID:
    """Insert a completed quiz attempt and its immutable answer_events."""
    att_id = uuid.uuid4()
    correct_count = sum(1 for _, _, _, is_ok in answers if is_ok)
    started_at = event_time - timedelta(minutes=5)
    await conn.execute(
        """
        INSERT INTO quiz_attempts (
            id, tenant_id, enrollment_id, activity_id, student_id,
            attempt_number, status, score, total_questions, correct_answers,
            origin, started_at, completed_at, adaptation_status
        ) VALUES (
            $1, $2, $3, $4, $5,
            1, 'completed'::attempt_status_enum, $6, $7, $8,
            'direct'::learning_origin_enum, $9, $10, 'completed'::adaptation_status_enum
        );
        """,
        att_id,
        tenant_id,
        enrollment_id,
        activity_id,
        student_id,
        score,
        len(answers),
        correct_count,
        started_at,
        event_time,
    )
    for seq, (q_id, kc_id, opt_id, is_ok) in enumerate(answers, start=1):
        await conn.execute(
            """
            INSERT INTO answer_events (
                tenant_id, attempt_id, student_id, question_id, knowledge_component_id,
                selected_option_id, is_correct, attempt_number, response_time_seconds,
                idempotency_key, event_timestamp, activity_id, question_sequence
            ) VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, 1, 6.5,
                $8, $9, $10, $11
            );
            """,
            tenant_id,
            att_id,
            student_id,
            q_id,
            kc_id,
            opt_id,
            is_ok,
            uuid.uuid4(),
            event_time,
            activity_id,
            seq,
        )
    return att_id


class TestR35TeacherAnalyticsAndSecurity:
    """Verification suite for TASK R3.5A teacher analytics backend."""

    @pytest.mark.asyncio
    async def test_1_access_isolation_student_cross_teacher_and_cross_tenant(
        self, db_conn: asyncpg.Connection, r35_env: dict[str, Any]
    ):
        """Enforce 403/404 boundaries for students, co-teachers on same course, and external tenants."""
        ctx = r35_env
        now = datetime.now(UTC)

        # Create one attempt for Teacher B's student inside the shared course's Teacher B section
        att_b_id = await _seed_attempt_with_answers(
            db_conn,
            tenant_id=ctx["tenant_a"],
            student_id=ctx["student_b_same_tenant"],
            enrollment_id=ctx["enr_b"],
            activity_id=ctx["act_b"],
            answers=[(ctx["q_b_id"], ctx["kc_only_b"], ctx["opt_b_ok"], True)],
            event_time=now - timedelta(hours=2),
            score=100.0,
        )

        # Also enroll student_a0 into NOTHING on Teacher B; check student_b_same_tenant isolation
        h_ta = {"Authorization": f"Bearer {ctx['tokens']['teacher_a']}"}
        h_tc = {"Authorization": f"Bearer {ctx['tokens']['teacher_c']}"}
        h_stu = {"Authorization": f"Bearer {ctx['tokens']['student_a0']}"}

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # A. Student forbidden from ALL /teacher/* + activity results + course sections
            for url in (
                "/api/v1/teacher/dashboard",
                "/api/v1/teacher/courses",
                "/api/v1/teacher/students",
                f"/api/v1/teacher/students/{ctx['students_a'][0]}",
                "/api/v1/teacher/reports",
                f"/api/v1/activities/{ctx['act_a']}/results",
                f"/api/v1/courses/{ctx['course_shared']}/sections",
            ):
                res = await client.get(url, headers=h_stu)
                assert res.status_code == 403, f"Expected 403 for student on {url}, got {res.status_code}"

            # B. Teacher A only sees own sections/students/activities
            res_dash = await client.get("/api/v1/teacher/dashboard", headers=h_ta)
            assert res_dash.status_code == 200
            dash_sec_ids = {s["id"] for s in res_dash.json()["sections"]}
            assert dash_sec_ids == {str(ctx["sec_a1"]), str(ctx["sec_a2"])}
            assert str(ctx["sec_b_shared"]) not in dash_sec_ids

            res_students = await client.get("/api/v1/teacher/students", headers=h_ta)
            assert res_students.status_code == 200
            roster_ids = {s["student_id"] for s in res_students.json()}
            assert str(ctx["student_b_same_tenant"]) not in roster_ids
            assert str(ctx["student_other_tenant"]) not in roster_ids
            assert roster_ids == {str(sid) for sid in ctx["students_a"]}

            # Teacher A filtering by Teacher B's section (same course/tenant) or Tenant B section -> 403/404
            for url in (
                f"/api/v1/teacher/dashboard?section_id={ctx['sec_b_shared']}",
                f"/api/v1/teacher/dashboard?section_id={ctx['sec_c']}",
                f"/api/v1/teacher/students?section_id={ctx['sec_b_shared']}",
                f"/api/v1/teacher/reports?section_id={ctx['sec_b_shared']}",
                f"/api/v1/teacher/reports?course_id={ctx['course_only_b']}",
                f"/api/v1/teacher/students/{ctx['student_b_same_tenant']}",
                f"/api/v1/teacher/students/{ctx['student_other_tenant']}",
                f"/api/v1/teacher/students/{ctx['students_a'][0]}?section_id={ctx['sec_b_shared']}",
            ):
                res = await client.get(url, headers=h_ta)
                assert res.status_code in (403, 404), f"Leak risk on {url}: {res.status_code} {res.text}"

            # Teacher A accessing Teacher B's activity in SAME shared course -> 403/404
            res_act_b = await client.get(f"/api/v1/activities/{ctx['act_b']}/results", headers=h_ta)
            assert res_act_b.status_code in (403, 404)

            # Teacher A accessing attempt results of Teacher B's student -> 403/404
            res_att_b = await client.get(
                f"/api/v1/students/me/attempts/{att_b_id}/results", headers=h_ta
            )
            assert res_att_b.status_code in (403, 404)

            # Teacher A's activity list excludes Teacher B's activity even on shared course
            res_acts = await client.get("/api/v1/activities", headers=h_ta)
            assert res_acts.status_code == 200
            act_ids_for_a = {a["id"] for a in res_acts.json()}
            assert str(ctx["act_a"]) in act_ids_for_a
            assert str(ctx["act_b"]) not in act_ids_for_a

            # Course sections endpoint rejects unassigned teacher & only exposes own sections
            res_sec_unassigned = await client.get(
                f"/api/v1/courses/{ctx['course_only_b']}/sections", headers=h_ta
            )
            assert res_sec_unassigned.status_code in (403, 404)
            res_sec_shared = await client.get(
                f"/api/v1/courses/{ctx['course_shared']}/sections", headers=h_ta
            )
            assert res_sec_shared.status_code == 200
            assert {s["id"] for s in res_sec_shared.json()} == {
                str(ctx["sec_a1"]),
                str(ctx["sec_a2"]),
            }

            # Cross-tenant teacher C gets 403/404 for Tenant A's course/activity/student
            assert (
                await client.get(f"/api/v1/activities/{ctx['act_a']}/results", headers=h_tc)
            ).status_code in (403, 404)
            assert (
                await client.get(f"/api/v1/teacher/students/{ctx['students_a'][0]}", headers=h_tc)
            ).status_code in (403, 404)

            # Teacher endpoints do NOT permit mutations of predictions / knowledge states / answer events
            assert (
                await client.post(
                    f"/api/v1/teacher/students/{ctx['students_a'][0]}",
                    headers=h_ta,
                    json={"p_mastery": 0.99},
                )
            ).status_code in (404, 405)

    @pytest.mark.asyncio
    async def test_2_zero_records_and_small_vs_sufficient_sample_rigor(
        self, db_conn: asyncpg.Connection, r35_env: dict[str, Any]
    ):
        """Validate 0-record safety, low_sample_warning=True (<5 students or <15 events), and False (>=5 & >=15)."""
        ctx = r35_env
        h_empty = {"Authorization": f"Bearer {ctx['tokens']['teacher_empty']}"}
        h_ta = {"Authorization": f"Bearer {ctx['tokens']['teacher_a']}"}
        now = datetime.now(UTC)

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Teacher with 0 sections -> clean 200, no 500, low_sample_warning=True
            r_dash_0 = await client.get("/api/v1/teacher/dashboard", headers=h_empty)
            assert r_dash_0.status_code == 200
            d0 = r_dash_0.json()
            assert d0["total_students"] == 0
            assert d0["average_accuracy"] is None
            assert d0["sample_size_students"] == 0
            assert d0["sample_size_events"] == 0
            assert d0["period_start"] is None
            assert d0["period_end"] is None
            assert d0["low_sample_warning"] is True

            r_rep_0 = await client.get("/api/v1/teacher/reports", headers=h_empty)
            assert r_rep_0.status_code == 200
            rep0 = r_rep_0.json()
            assert rep0["ai_insight"] is None
            assert rep0["sample_size_students"] == 0
            assert rep0["sample_size_events"] == 0
            assert rep0["low_sample_warning"] is True
            assert rep0["top_error_questions"] == []

            # 2. Teacher A BEFORE any quiz attempts: 6 enrolled students, 0 attempts -> no false "Refuerzo sugerido"
            d_before = (await client.get("/api/v1/teacher/dashboard", headers=h_ta)).json()
            assert d_before["total_students"] == 6
            assert d_before["average_accuracy"] is None
            assert d_before["proficiency_distribution"]["insufficient_evidence"] == 6
            assert d_before["proficiency_distribution"]["requiring_reinforcement"] == 0
            assert d_before["students_requiring_reinforcement"] == []
            assert d_before["low_sample_warning"] is True

            # 3. Small sample (< 5 students): seed 3 students x 3 answers = 9 events
            q1, kc1, q1_ok, q1_bad = ctx["questions"][0]
            q2, _, q2_ok, q2_bad = ctx["questions"][1]
            q3, kc2, q3_ok, q3_bad = ctx["questions"][2]

            for idx in range(3):
                t_i = now - timedelta(hours=10 - idx)
                await _seed_attempt_with_answers(
                    db_conn,
                    tenant_id=ctx["tenant_a"],
                    student_id=ctx["students_a"][idx],
                    enrollment_id=ctx["enrollments_a"][idx],
                    activity_id=ctx["act_a"],
                    answers=[
                        (q1, kc1, q1_ok, True),
                        (q2, kc1, q2_bad, False),
                        (q3, kc2, q3_bad, False),
                    ],
                    event_time=t_i,
                    score=33.33,
                )

            d_small = (await client.get("/api/v1/teacher/dashboard", headers=h_ta)).json()
            assert d_small["sample_size_students"] == 3
            assert d_small["sample_size_events"] == 9
            assert d_small["low_sample_warning"] is True
            assert d_small["period_start"] is not None
            assert d_small["period_end"] is not None

            rep_small = (await client.get("/api/v1/teacher/reports", headers=h_ta)).json()
            assert rep_small["sample_size_students"] == 3
            assert rep_small["sample_size_events"] == 9
            assert rep_small["low_sample_warning"] is True
            assert all(k["low_sample_warning"] is True for k in rep_small["kc_performance_overview"])

            act_res_small = (
                await client.get(f"/api/v1/activities/{ctx['act_a']}/results", headers=h_ta)
            ).json()
            assert act_res_small["sample_size_students"] == 3
            assert act_res_small["sample_size_events"] == 9
            assert act_res_small["low_sample_warning"] is True

            # 3b. Asymmetric threshold: >= 5 students (5 students) with < 15 events (11 events) -> still low_sample_warning=True
            for idx in (3, 4):
                await _seed_attempt_with_answers(
                    db_conn,
                    tenant_id=ctx["tenant_a"],
                    student_id=ctx["students_a"][idx],
                    enrollment_id=ctx["enrollments_a"][idx],
                    activity_id=ctx["act_a"],
                    answers=[(q1, kc1, q1_ok, True)],
                    event_time=now - timedelta(hours=6 - idx),
                    score=100.0,
                )

            d_mid = (await client.get(f"/api/v1/teacher/dashboard?section_id={ctx['sec_a1']}", headers=h_ta)).json()
            assert d_mid["sample_size_students"] == 5
            assert d_mid["sample_size_events"] == 11
            assert d_mid["low_sample_warning"] is True

            # 4. Sufficient sample (>= 5 students AND >= 15 events): seed second activity with 4 more answers on Sec A1
            act_a2 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO activities (
                    id, tenant_id, course_id, created_by, title, activity_type, status, feedback_policy, is_active, published_at
                ) VALUES ($1, $2, $3, $4, 'Práctica Complementaria', 'practice'::activity_type_enum, 'published'::activity_status_enum, 'upon_completion'::feedback_policy_enum, true, now());
                """,
                act_a2,
                ctx["tenant_a"],
                ctx["course_shared"],
                ctx["teacher_a"],
            )
            await db_conn.execute(
                "INSERT INTO activity_sections (tenant_id, activity_id, section_id) VALUES ($1, $2, $3);",
                ctx["tenant_a"],
                act_a2,
                ctx["sec_a1"],
            )
            for idx in (3, 4):
                await _seed_attempt_with_answers(
                    db_conn,
                    tenant_id=ctx["tenant_a"],
                    student_id=ctx["students_a"][idx],
                    enrollment_id=ctx["enrollments_a"][idx],
                    activity_id=act_a2,
                    answers=[(q2, kc1, q2_ok, True), (q3, kc2, q3_ok, True)],
                    event_time=now - timedelta(hours=3 - (idx - 3)),
                    score=100.0,
                )

            d_ok = (await client.get(f"/api/v1/teacher/dashboard?section_id={ctx['sec_a1']}", headers=h_ta)).json()
            assert d_ok["sample_size_students"] == 5
            assert d_ok["sample_size_events"] == 15
            assert d_ok["low_sample_warning"] is False

            rep_ok = (await client.get(f"/api/v1/teacher/reports?section_id={ctx['sec_a1']}", headers=h_ta)).json()
            assert rep_ok["sample_size_students"] == 5
            assert rep_ok["sample_size_events"] == 15
            assert rep_ok["low_sample_warning"] is False
            sec_a1_metric = next(s for s in rep_ok["sections_summary"] if s["section_id"] == str(ctx["sec_a1"]))
            assert sec_a1_metric["sample_size_students"] == 5
            assert sec_a1_metric["sample_size_events"] == 15
            assert sec_a1_metric["low_sample_warning"] is False
            # Individual questions have 5 students & 5 events (< 15 events -> still flagged at question level!)
            q1_err = next(qm for qm in rep_ok["top_error_questions"] if qm["question_id"] == str(q1))
            assert q1_err["sample_size_students"] == 5
            assert q1_err["sample_size_events"] == 5
            assert q1_err["low_sample_warning"] is True

            # Validate sufficient sample threshold (>=5 and >=15) directly on /activities/{id}/results as well
            act_res_mid = (
                await client.get(f"/api/v1/activities/{ctx['act_a']}/results", headers=h_ta)
            ).json()
            assert act_res_mid["sample_size_students"] == 5
            assert act_res_mid["sample_size_events"] == 11
            assert act_res_mid["low_sample_warning"] is True

            # Insert 2nd attempts on act_a for students 3 & 4 (total 15 events on act_a)
            att_extra = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO quiz_attempts (
                    id, tenant_id, enrollment_id, activity_id, student_id,
                    attempt_number, status, score, total_questions, correct_answers,
                    origin, started_at, completed_at, adaptation_status
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    2, 'completed'::attempt_status_enum, 100.0, 4, 4,
                    'direct'::learning_origin_enum, $6, $7, 'completed'::adaptation_status_enum
                );
                """,
                att_extra,
                ctx["tenant_a"],
                ctx["enrollments_a"][3],
                ctx["act_a"],
                ctx["students_a"][3],
                now - timedelta(minutes=10),
                now - timedelta(minutes=5),
            )
            # 2 answers from att_extra + 2 from student 4 attempt 2 -> distinct (attempt_id, question_id) = 15
            att_extra2 = uuid.uuid4()
            await db_conn.execute(
                """
                INSERT INTO quiz_attempts (
                    id, tenant_id, enrollment_id, activity_id, student_id,
                    attempt_number, status, score, total_questions, correct_answers,
                    origin, started_at, completed_at, adaptation_status
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    2, 'completed'::attempt_status_enum, 100.0, 2, 2,
                    'direct'::learning_origin_enum, $6, $7, 'completed'::adaptation_status_enum
                );
                """,
                att_extra2,
                ctx["tenant_a"],
                ctx["enrollments_a"][4],
                ctx["act_a"],
                ctx["students_a"][4],
                now - timedelta(minutes=8),
                now - timedelta(minutes=4),
            )
            for att_u, st_u, pairs in [
                (att_extra, ctx["students_a"][3], [(q2, kc1, q2_ok), (q3, kc2, q3_ok)]),
                (att_extra2, ctx["students_a"][4], [(q2, kc1, q2_ok), (q3, kc2, q3_ok)]),
            ]:
                for seq_i, (qid_i, kcid_i, opt_i) in enumerate(pairs, start=1):
                    await db_conn.execute(
                        """
                        INSERT INTO answer_events (
                            tenant_id, attempt_id, student_id, question_id, knowledge_component_id,
                            selected_option_id, is_correct, attempt_number, response_time_seconds,
                            idempotency_key, event_timestamp, activity_id, question_sequence
                        ) VALUES ($1, $2, $3, $4, $5, $6, true, 2, 4.0, $7, $8, $9, $10);
                        """,
                        ctx["tenant_a"],
                        att_u,
                        st_u,
                        qid_i,
                        kcid_i,
                        opt_i,
                        uuid.uuid4(),
                        now - timedelta(minutes=4),
                        ctx["act_a"],
                        seq_i,
                    )

            act_res_ok = (
                await client.get(f"/api/v1/activities/{ctx['act_a']}/results", headers=h_ta)
            ).json()
            assert act_res_ok["sample_size_students"] == 5
            assert act_res_ok["sample_size_events"] == 15
            assert act_res_ok["low_sample_warning"] is False

    @pytest.mark.asyncio
    async def test_3_pii_minimization_observed_vs_predictive_and_student_detail(
        self, db_conn: asyncpg.Connection, r35_env: dict[str, Any]
    ):
        """Verify zero PII leakage, clear separation of observed vs predictive, and /teacher/students/{id}."""
        ctx = r35_env
        now = datetime.now(UTC)
        q1, kc1, q1_ok, q1_bad = ctx["questions"][0]
        q2, _, q2_ok, _ = ctx["questions"][1]
        q3, kc2, _, q3_bad = ctx["questions"][2]

        st0 = ctx["students_a"][0]
        enr0 = ctx["enrollments_a"][0]
        await _seed_attempt_with_answers(
            db_conn,
            tenant_id=ctx["tenant_a"],
            student_id=st0,
            enrollment_id=enr0,
            activity_id=ctx["act_a"],
            answers=[
                (q1, kc1, q1_ok, True),
                (q2, kc1, q2_ok, True),
                (q3, kc2, q3_bad, False),
            ],
            event_time=now - timedelta(hours=1),
            score=66.67,
        )

        # Insert model_version, student_knowledge_states, prediction, exposure & completed review
        mv_id = uuid.uuid4()
        await db_conn.execute(
            """
            INSERT INTO model_versions (id, model_name, version, artifact_uri, metrics, is_active)
            VALUES ($1, 'das3h_baseline', $2, 'models/das3h.joblib', '{"auc": 0.84}'::jsonb, true);
            """,
            mv_id,
            f"das3h-r35-{ctx['uid']}",
        )
        await db_conn.execute(
            """
            INSERT INTO student_knowledge_states (tenant_id, student_id, knowledge_component_id, p_mastery, confidence, total_interactions, last_updated_at)
            VALUES
                ($1, $2, $3, 0.860, 0.780, 6, $5),
                ($1, $2, $4, 0.580, 0.650, 4, $5);
            """,
            ctx["tenant_a"],
            st0,
            kc1,
            kc2,
            now,
        )
        await db_conn.execute(
            """
            INSERT INTO predictions (
                tenant_id, student_id, knowledge_component_id, model_version_id,
                prediction_horizon_hours, predicted_recall_probability, estimated_risk,
                risk_level, input_event_cutoff, prediction_status, created_at
            ) VALUES
                ($1, $2, $3, $4, 24, 0.880, 0.120, 'low'::risk_level_enum, $5, 'valid'::prediction_status_enum, $5),
                ($1, $2, $6, $4, 24, 0.620, 0.380, 'high'::risk_level_enum, $5, 'valid'::prediction_status_enum, $5);
            """,
            ctx["tenant_a"],
            st0,
            kc1,
            mv_id,
            now,
            kc2,
        )
        await db_conn.execute(
            """
            INSERT INTO content_exposure_events (
                tenant_id, student_id, student_id_pseudo, microcontent_id,
                knowledge_component_id, exposure_type, started_at, completed_at,
                duration_seconds, completion_status, session_id, idempotency_key, origin
            ) VALUES (
                $1, $2, $3, $4, $5, 'review_study'::exposure_type_enum,
                $6, $7, 180, 'completed'::exposure_completion_status_enum,
                $8, $9, 'direct'::learning_origin_enum
            );
            """,
            ctx["tenant_a"],
            st0,
            uuid.uuid4(),
            ctx["mc1"],
            kc1,
            now - timedelta(minutes=3),
            now,
            uuid.uuid4(),
            uuid.uuid4(),
        )
        await db_conn.execute(
            """
            INSERT INTO recommendations (
                id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                selection_method, decision_reason, status, completed_at, created_at
            ) VALUES (
                $1, $2, $3, $4, $5, 'predictive_model'::recommendation_method_enum,
                'Tech rationale hidden from student', 'completed'::recommendation_status_enum, $6, $7
            );
            """,
            uuid.uuid4(),
            ctx["tenant_a"],
            st0,
            kc2,
            ctx["mc2"],
            now,
            now - timedelta(hours=1),
        )

        h_ta = {"Authorization": f"Bearer {ctx['tokens']['teacher_a']}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            dash = (await client.get("/api/v1/teacher/dashboard", headers=h_ta)).json()
            students = (await client.get("/api/v1/teacher/students", headers=h_ta)).json()
            detail = (await client.get(f"/api/v1/teacher/students/{st0}", headers=h_ta)).json()
            reports = (await client.get("/api/v1/teacher/reports", headers=h_ta)).json()
            act_results = (await client.get(f"/api/v1/activities/{ctx['act_a']}/results", headers=h_ta)).json()

            # 1. Strict PII check on ALL payloads
            for payload in (dash, students, detail, reports, act_results):
                assert_no_pii_in_payload(payload, ctx["student_emails"])

            # 2. Dashboard observed vs predictive separation
            assert dash["observed_summary"]["total_answers"] == 3
            assert dash["observed_summary"]["average_accuracy"] == pytest.approx(66.7, abs=0.2)
            assert dash["predictive_summary"]["latest_model_version"] == f"das3h-r35-{ctx['uid']}"
            assert dash["predictive_summary"]["disclaimer_code"] == "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"
            assert dash["predictive_summary"]["average_p_mastery"] == pytest.approx(0.72, abs=0.01)

            # 3. Reports top error questions + observed vs predictive KCs
            assert len(reports["top_error_questions"]) == 3
            worst_q = reports["top_error_questions"][0]
            assert worst_q["question_id"] == str(q3)
            assert worst_q["error_rate"] == 100.0
            assert worst_q["sample_size_events"] == 1
            assert reports["predictive_summary"]["disclaimer_code"] == "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"

            kc_map = {item["kc_id"]: item for item in reports["kc_performance_overview"]}
            assert kc_map[str(kc1)]["observed_metrics"]["observed_accuracy"] == 100.0
            assert kc_map[str(kc1)]["predictive_estimate"]["retention_band"] == "consolidated"
            assert kc_map[str(kc2)]["observed_metrics"]["observed_accuracy"] == 0.0
            assert kc_map[str(kc2)]["predictive_estimate"]["retention_band"] == "suggested_reinforcement"

            # 4. Student Detail Endpoint checks
            assert detail["student_id"] == str(st0)
            assert detail["student_id_pseudo"] is not None
            assert detail["observed_summary"]["completed_activities"] == 1
            assert detail["observed_summary"]["total_answers"] == 3
            assert detail["observed_summary"]["completed_reviews_count"] == 1
            assert detail["observed_summary"]["total_study_minutes"] == 3
            assert detail["predictive_summary"]["latest_model_version"] == f"das3h-r35-{ctx['uid']}"
            assert len(detail["activity_history"]) == 1
            assert len(detail["recommendations"]) == 1
            assert "decision_reason" not in detail["recommendations"][0]

            st_kc_map = {k["knowledge_component_id"]: k for k in detail["kc_breakdown"]}
            assert st_kc_map[str(kc1)]["observed_metrics"]["observed_accuracy"] == 1.0
            assert st_kc_map[str(kc1)]["predictive_estimate"]["retention_band"] == "consolidated"
            assert st_kc_map[str(kc2)]["observed_metrics"]["completed_reviews"] == 1
            assert st_kc_map[str(kc2)]["predictive_estimate"]["retention_band"] == "suggested_reinforcement"
            assert st_kc_map[str(kc2)]["predictive_estimate"]["disclaimer_code"] == "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"

    @pytest.mark.asyncio
    async def test_4_adaptive_cycle_counts_and_no_content_available_kcs(
        self, db_conn: asyncpg.Connection, r35_env: dict[str, Any]
    ):
        """Verify exact recommendation lifecycle status counts, top KCs, and no_content_available_kcs."""
        ctx = r35_env
        now = datetime.now(UTC)

        # Insert real recommendations across states for Teacher A's students:
        # 1 pending (kc1), 1 delivered (kc1), 1 in_progress (kc2), 2 completed (kc1, kc2), 1 expired (kc1)
        # Plus 1 pending in Teacher B's exclusive course to ensure strict isolation!
        recs_to_insert = [
            (ctx["students_a"][0], ctx["kc1"], ctx["mc1"], "pending"),
            (ctx["students_a"][1], ctx["kc1"], ctx["mc1"], "delivered"),
            (ctx["students_a"][2], ctx["kc2"], ctx["mc2"], "in_progress"),
            (ctx["students_a"][3], ctx["kc1"], ctx["mc1"], "completed"),
            (ctx["students_a"][4], ctx["kc2"], ctx["mc2"], "completed"),
            (ctx["students_a"][0], ctx["kc1"], ctx["mc1"], "expired"),
            # Noise for Teacher B's student in Teacher B's course
            (ctx["student_b_same_tenant"], ctx["kc_only_b"], ctx["mc1"], "pending"),
        ]
        for st_id, kc_id, mc_id, st_status in recs_to_insert:
            completed_at_val = now if st_status == "completed" else None
            await db_conn.execute(
                """
                INSERT INTO recommendations (
                    id, tenant_id, student_id, knowledge_component_id, microcontent_id,
                    selection_method, decision_reason, status, created_at,
                    completed_at
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    'rule_based_fallback'::recommendation_method_enum,
                    'Test adaptive cycle',
                    $6::recommendation_status_enum,
                    $7,
                    $8
                );
                """,
                uuid.uuid4(),
                ctx["tenant_a"],
                st_id,
                kc_id,
                mc_id,
                st_status,
                now,
                completed_at_val,
            )

        h_ta = {"Authorization": f"Bearer {ctx['tokens']['teacher_a']}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            dash = (await client.get("/api/v1/teacher/dashboard", headers=h_ta)).json()
            rep = (await client.get("/api/v1/teacher/reports", headers=h_ta)).json()

            for payload in (dash, rep):
                cycle = payload["adaptive_cycle"]
                counts = cycle["recommendations_by_status"]
                # pending + delivered = 2, delivered = 1, in_progress = 1, completed = 2, expired = 1
                assert counts["pending"] == 2
                assert counts["delivered"] == 1
                assert counts["in_progress"] == 1
                assert counts["completed"] == 2
                assert counts["expired"] == 1
                assert counts["total"] == 6

                top_kcs = cycle["top_recommended_kcs"]
                assert len(top_kcs) == 2
                assert top_kcs[0]["knowledge_component_id"] == str(ctx["kc1"])
                assert top_kcs[0]["recommendations_count"] == 4
                assert top_kcs[1]["knowledge_component_id"] == str(ctx["kc2"])
                assert top_kcs[1]["recommendations_count"] == 2
                assert str(ctx["kc_only_b"]) not in {k["knowledge_component_id"] for k in top_kcs}

                no_content = cycle["no_content_available_kcs"]
                no_content_ids = {k["knowledge_component_id"] for k in no_content}
                assert str(ctx["kc_no_content"]) in no_content_ids
                assert str(ctx["kc1"]) not in no_content_ids
                assert str(ctx["kc2"]) not in no_content_ids
                target_nc = next(k for k in no_content if k["knowledge_component_id"] == str(ctx["kc_no_content"]))
                assert target_nc["published_microcontents_count"] == 0
                assert target_nc["affected_students_count"] == 6

            assert dash["active_recommendations_count"] == 3  # 2 pending+delivered + 1 in_progress
            assert dash["completed_reviews_count"] == 2

    @pytest.mark.asyncio
    async def test_5_cold_start_teacher_path_populates_initial_microcontent(
        self, db_conn: asyncpg.Connection, r35_env: dict[str, Any]
    ):
        """Verify COLD_START_TEACHER_PATH resolves initial_microcontent_id/title and returns null when none published."""
        ctx = r35_env
        st5 = ctx["students_a"][5]
        h_s5 = {"Authorization": f"Bearer {ctx['tokens']['student_a5']}"}

        # Reorder question sequence or verify mc2 vs mc1 priority: student has 0 answers, 0 recs, 0 diagnostic,
        # and Teacher A published act_a targeting sec_a2 with questions starting on kc1 (mc1) then kc2 (mc2).
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            res_with_mc = await client.get("/api/v1/students/me/dashboard", headers=h_s5)
            assert res_with_mc.status_code == 200
            d1 = res_with_mc.json()
            assert d1["plan_state"] == "cold_start_teacher_path"
            assert d1["cold_start_context"]["initial_microcontent_id"] == str(ctx["mc1"])
            assert d1["cold_start_context"]["initial_microcontent_title"] == "Ficha 1: Máquinas de Vapor"

            # Unpublish all microcontents in course -> initial_microcontent_id/title must remain null
            await db_conn.execute(
                "UPDATE microcontents SET is_published = false WHERE id IN ($1, $2);",
                ctx["mc1"],
                ctx["mc2"],
            )
            res_no_mc = await client.get("/api/v1/students/me/dashboard", headers=h_s5)
            assert res_no_mc.status_code == 200
            d2 = res_no_mc.json()
            assert d2["plan_state"] == "cold_start_teacher_path"
            assert d2["cold_start_context"]["initial_microcontent_id"] is None
            assert d2["cold_start_context"]["initial_microcontent_title"] is None
