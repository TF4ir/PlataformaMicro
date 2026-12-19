"""Phase 1 Experimental Pilot Readiness Integration Tests.

Covers against real PostgreSQL (with Phase 1 migrations applied):
1. Schema, RLS on kc_relationships, and zero-PII columns on view_research_interaction_logs.
2. Strict quarantine before available_from (403 detail, 422 start) and section quarantine window.
3. Item pool isolation (delayed_assessment disjoint from all; O0/O1 disjoint from practice).
4. Experimental (GE) vs Control (GC) isolation (dashboard, recs, evaluate, submit adaptation_status).
5. Non-contamination of O0 (pre-pilot), O1 (immediate), O2 (delayed), and relearning in ML history.
6. Dashboard temporal decay refresh generating recommendation with p_now, p_168h, threshold_used.
7. Relearning >= 80% cycle (HE3): retry allowed until met, cumulative seconds tracked, 409 once met.
8. Time limit enforcement (TIME_LIMIT_EXCEEDED after grace seconds).
9. Research export endpoints (/api/v1/research/exports/*) JSON & CSV zero PII + teacher isolation.
10. Section study-config PATCH and kc_relationships CRUD.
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


def _create_jwt(user_id: uuid.UUID, tenant_id: uuid.UUID, role: str, email: str) -> str:
    now = datetime.now(UTC)
    payload = {
        "iss": "http://127.0.0.1:54321/auth/v1",
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "app_metadata": {"provider": "email", "role": role, "tenant_id": str(tenant_id)},
        "user_metadata": {"role": role, "tenant_id": str(tenant_id)},
        "tenant_id": str(tenant_id),
        "aud": "authenticated",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=2)).timestamp()),
    }
    return jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")


@pytest.fixture
async def phase1_ctx() -> Any:
    import app.content_generation.infrastructure.database as db_mod

    pool = await asyncpg.create_pool(dsn=DATABASE_URL, min_size=1, max_size=5)
    old_pool = db_mod._POOL
    db_mod._POOL = pool

    tenant_id = uuid.uuid4()
    teacher_ge_id = uuid.uuid4()
    teacher_gc_id = uuid.uuid4()
    researcher_id = uuid.uuid4()
    student_ge_id = uuid.uuid4()
    student_gc_id = uuid.uuid4()
    course_id = uuid.uuid4()
    unit_id = uuid.uuid4()
    kc1_id = uuid.uuid4()
    kc2_id = uuid.uuid4()
    sec_ge_id = uuid.uuid4()
    sec_gc_id = uuid.uuid4()
    enr_ge_id = uuid.uuid4()
    enr_gc_id = uuid.uuid4()
    mc_id = uuid.uuid4()

    q_ids: list[uuid.UUID] = []
    ok_opts: list[uuid.UUID] = []
    bad_opts: list[uuid.UUID] = []

    async with pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO tenants (id, name, slug) VALUES ($1, 'Colegio Fase 1', $2);",
            tenant_id,
            f"phase1-{tenant_id.hex[:8]}",
        )
        for uid, email in [
            (teacher_ge_id, f"t-ge-{tenant_id.hex[:6]}@test.edu"),
            (teacher_gc_id, f"t-gc-{tenant_id.hex[:6]}@test.edu"),
            (researcher_id, f"res-{tenant_id.hex[:6]}@test.edu"),
            (student_ge_id, f"s-ge-{tenant_id.hex[:6]}@test.edu"),
            (student_gc_id, f"s-gc-{tenant_id.hex[:6]}@test.edu"),
        ]:
            await conn.execute(
                "INSERT INTO auth.users (id, email) VALUES ($1, $2);",
                uid,
                email,
            )

        await conn.execute(
            """
            INSERT INTO profiles (id, tenant_id, full_name, role, student_code) VALUES
            ($1, $6, 'Docente GE PII', 'teacher'::user_role, NULL),
            ($2, $6, 'Docente GC PII', 'teacher'::user_role, NULL),
            ($3, $6, 'Investigador', 'researcher'::user_role, NULL),
            ($4, $6, 'Alumno Real GE SecretName', 'student'::user_role, $7),
            ($5, $6, 'Alumno Real GC SecretName', 'student'::user_role, $8);
            """,
            teacher_ge_id,
            teacher_gc_id,
            researcher_id,
            student_ge_id,
            student_gc_id,
            tenant_id,
            f"GE-{tenant_id.hex[:6]}",
            f"GC-{tenant_id.hex[:6]}",
        )

        await conn.execute(
            "INSERT INTO courses (id, tenant_id, code, name, is_active) VALUES ($1, $2, $3, 'Ciencias Piloto', true);",
            course_id,
            tenant_id,
            f"SCI-{tenant_id.hex[:6]}",
        )
        await conn.execute(
            "INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES ($1, $2, $3, 'Unidad 1', 1);",
            unit_id,
            tenant_id,
            course_id,
        )
        await conn.execute(
            """
            INSERT INTO knowledge_components (id, tenant_id, unit_id, name, difficulty_prior) VALUES
            ($1, $3, $4, 'KC Concepto A', 0.500),
            ($2, $3, $4, 'KC Concepto B', 0.550);
            """,
            kc1_id,
            kc2_id,
            tenant_id,
            unit_id,
        )
        await conn.execute(
            """
            INSERT INTO microcontents (id, tenant_id, knowledge_component_id, title, content_type, content_body, estimated_duration_seconds, created_by, is_published)
            VALUES ($1, $2, $3, 'Microlección A', 'text_summary', '{"summary": "Resumen A"}'::jsonb, 180, $4, true);
            """,
            mc_id,
            tenant_id,
            kc1_id,
            teacher_ge_id,
        )
        await conn.execute(
            """
            INSERT INTO sections (id, tenant_id, course_id, teacher_id, name, study_condition) VALUES
            ($1, $5, $6, $3, '5A Experimental', 'experimental'::study_condition_enum),
            ($2, $5, $6, $4, '5B Control', 'control_no_platform'::study_condition_enum);
            """,
            sec_ge_id,
            sec_gc_id,
            teacher_ge_id,
            teacher_gc_id,
            tenant_id,
            course_id,
        )
        await conn.execute(
            """
            INSERT INTO enrollments (id, tenant_id, section_id, student_id) VALUES
            ($1, $5, $3, $6),
            ($2, $5, $4, $7);
            """,
            enr_ge_id,
            enr_gc_id,
            sec_ge_id,
            sec_gc_id,
            tenant_id,
            student_ge_id,
            student_gc_id,
        )

        # Create 10 questions on kc1 for disjoint O0, O1, O2, practice, relearning pools
        for i in range(10):
            qid = uuid.uuid4()
            ok_id = uuid.uuid4()
            bad_id = uuid.uuid4()
            await conn.execute(
                """
                INSERT INTO questions (id, tenant_id, knowledge_component_id, question_text, question_type, difficulty, explanation, is_active, created_by)
                VALUES ($1, $2, $3, $4, 'multiple_choice', 0.50, 'Explicación base', true, $5);
                """,
                qid,
                tenant_id,
                kc1_id,
                f"Pregunta piloto #{i + 1}",
                teacher_ge_id,
            )
            await conn.execute(
                """
                INSERT INTO question_options (id, question_id, option_text, is_correct, order_index) VALUES
                ($1, $3, 'Correcta', true, 1),
                ($2, $3, 'Incorrecta', false, 2);
                """,
                ok_id,
                bad_id,
                qid,
            )
            q_ids.append(qid)
            ok_opts.append(ok_id)
            bad_opts.append(bad_id)

    ctx = {
        "pool": pool,
        "tenant_id": tenant_id,
        "teacher_ge_id": teacher_ge_id,
        "teacher_gc_id": teacher_gc_id,
        "researcher_id": researcher_id,
        "student_ge_id": student_ge_id,
        "student_gc_id": student_gc_id,
        "course_id": course_id,
        "kc1_id": kc1_id,
        "kc2_id": kc2_id,
        "sec_ge_id": sec_ge_id,
        "sec_gc_id": sec_gc_id,
        "enr_ge_id": enr_ge_id,
        "enr_gc_id": enr_gc_id,
        "mc_id": mc_id,
        "q_ids": q_ids,
        "ok_opts": ok_opts,
        "bad_opts": bad_opts,
        "t_ge_headers": {"Authorization": f"Bearer {_create_jwt(teacher_ge_id, tenant_id, 'teacher', 'tge@test.edu')}"},
        "t_gc_headers": {"Authorization": f"Bearer {_create_jwt(teacher_gc_id, tenant_id, 'teacher', 'tgc@test.edu')}"},
        "res_headers": {"Authorization": f"Bearer {_create_jwt(researcher_id, tenant_id, 'researcher', 'res@test.edu')}"},
        "s_ge_headers": {"Authorization": f"Bearer {_create_jwt(student_ge_id, tenant_id, 'student', 'sge@test.edu')}"},
        "s_gc_headers": {"Authorization": f"Bearer {_create_jwt(student_gc_id, tenant_id, 'student', 'sgc@test.edu')}"},
    }

    try:
        yield ctx
    finally:
        async with pool.acquire() as conn:
            await conn.execute("DELETE FROM recommendations WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM predictions WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM kc_relationships WHERE tenant_id = $1;", tenant_id)
            # Clean tenant cascade (answer_events is append-only; disable trigger for test teardown)
            await conn.execute("ALTER TABLE public.answer_events DISABLE TRIGGER trg_prevent_answer_events_mutation;")
            try:
                await conn.execute("DELETE FROM answer_events WHERE tenant_id = $1;", tenant_id)
            finally:
                await conn.execute("ALTER TABLE public.answer_events ENABLE TRIGGER trg_prevent_answer_events_mutation;")
            await conn.execute("DELETE FROM quiz_attempts WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM activity_sections WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM activities WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM microcontents WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM questions WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM enrollments WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM sections WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM knowledge_components WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM units WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM courses WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM profiles WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM tenants WHERE id = $1;", tenant_id)
            for uid in (teacher_ge_id, teacher_gc_id, researcher_id, student_ge_id, student_gc_id):
                await conn.execute("DELETE FROM auth.users WHERE id = $1;", uid)
        db_mod._POOL = old_pool
        await pool.close()


async def _create_and_publish(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    payload: dict[str, Any],
) -> dict[str, Any]:
    created = await client.post("/api/v1/activities", headers=headers, json=payload)
    assert created.status_code == 201, created.text
    act_id = created.json()["id"]
    published = await client.post(f"/api/v1/activities/{act_id}/publish", headers=headers)
    assert published.status_code == 200, published.text
    return dict(published.json())


@pytest.mark.asyncio
async def test_phase1_schema_rls_and_zero_pii_view(phase1_ctx: dict[str, Any]) -> None:
    pool = phase1_ctx["pool"]
    async with pool.acquire() as conn:
        # RLS enabled on kc_relationships
        rls_on = await conn.fetchval(
            "SELECT relrowsecurity FROM pg_class WHERE oid = 'public.kc_relationships'::regclass;"
        )
        assert rls_on is True

        # view_research_interaction_logs must contain zero PII columns
        cols = {
            r["column_name"]
            for r in await conn.fetch(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'view_research_interaction_logs';
                """
            )
        }
        assert "student_id_pseudo" in cols
        assert "study_condition" in cols
        for forbidden in ("student_id", "full_name", "email", "student_code", "dni"):
            assert forbidden not in cols


@pytest.mark.asyncio
async def test_phase1_item_quarantine_and_future_available_from(phase1_ctx: dict[str, Any]) -> None:
    ctx = phase1_ctx
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Publish practice with q0
        await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Práctica A",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][0])],
                "activity_type": "practice",
            },
        )

        # Reusing q0 in delayed_assessment must fail 422
        reuse_delayed = await client.post(
            "/api/v1/activities",
            headers=ctx["t_ge_headers"],
            json={
                "title": "Post-test O2 Contaminado",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][0])],
                "activity_type": "delayed_assessment",
            },
        )
        assert reuse_delayed.status_code == 422
        assert "ITEM_QUARANTINE_VIOLATION" in reuse_delayed.text

        # Reusing q0 in diagnostic must also fail 422
        reuse_diag = await client.post(
            "/api/v1/activities",
            headers=ctx["t_ge_headers"],
            json={
                "title": "Diag O0 Contaminado",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][0])],
                "activity_type": "diagnostic",
            },
        )
        assert reuse_diag.status_code == 422

        # Disjoint delayed_assessment scheduled in the future -> 403 preview, 422 start
        future_start = (datetime.now(UTC) + timedelta(days=7)).isoformat()
        future_end = (datetime.now(UTC) + timedelta(days=8)).isoformat()
        o2 = await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Post-test O2 Cuarentenado",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][1])],
                "activity_type": "delayed_assessment",
                "feedback_policy": "after_deadline",
                "available_from": future_start,
                "available_until": future_end,
            },
        )

        get_detail = await client.get(
            f"/api/v1/students/me/activities/{o2['id']}",
            headers=ctx["s_ge_headers"],
        )
        assert get_detail.status_code == 403
        assert get_detail.json()["code"] == "ACTIVITY_NOT_YET_AVAILABLE"

        start_res = await client.post(
            f"/api/v1/students/me/activities/{o2['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        assert start_res.status_code == 422


@pytest.mark.asyncio
async def test_phase1_section_config_and_kc_relationships_crud(phase1_ctx: dict[str, Any]) -> None:
    ctx = phase1_ctx
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Update GE section pilot & quarantine dates
        q_start = (datetime.now(UTC) + timedelta(days=20)).isoformat()
        q_end = (datetime.now(UTC) + timedelta(days=27)).isoformat()
        upd = await client.patch(
            f"/api/v1/sections/{ctx['sec_ge_id']}/study-config",
            headers=ctx["t_ge_headers"],
            json={
                "study_condition": "experimental",
                "quarantine_start_at": q_start,
                "quarantine_end_at": q_end,
            },
        )
        assert upd.status_code == 200, upd.text
        assert upd.json()["study_condition"] == "experimental"
        assert upd.json()["quarantine_start_at"] is not None

        # Cross-teacher forbidden
        forbid = await client.patch(
            f"/api/v1/sections/{ctx['sec_ge_id']}/study-config",
            headers=ctx["t_gc_headers"],
            json={"study_condition": "control_static"},
        )
        assert forbid.status_code == 403

        # KC relationship CRUD
        create_rel = await client.post(
            "/api/v1/kc-relationships",
            headers=ctx["t_ge_headers"],
            json={
                "source_kc_id": str(ctx["kc1_id"]),
                "target_kc_id": str(ctx["kc2_id"]),
                "relationship_type": "prerequisite",
                "strength": 0.9,
            },
        )
        assert create_rel.status_code == 201, create_rel.text
        rel_id = create_rel.json()["id"]

        listed = await client.get(
            f"/api/v1/courses/{ctx['course_id']}/kc-relationships",
            headers=ctx["res_headers"],
        )
        assert listed.status_code == 200
        assert any(r["id"] == rel_id for r in listed.json())

        deleted = await client.delete(
            f"/api/v1/kc-relationships/{rel_id}",
            headers=ctx["t_ge_headers"],
        )
        assert deleted.status_code == 204


@pytest.mark.asyncio
async def test_phase1_gc_isolation_quarantine_and_decay_refresh(phase1_ctx: dict[str, Any]) -> None:
    ctx = phase1_ctx
    pool = ctx["pool"]
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Control group dashboard is isolated with zero adaptive recs
        gc_dash = await client.get("/api/v1/students/me/dashboard", headers=ctx["s_gc_headers"])
        assert gc_dash.status_code == 200
        assert gc_dash.json()["study_condition"] == "control_no_platform"
        assert gc_dash.json()["plan_state"] == "control_group_standard"
        assert gc_dash.json()["learning_plan"] == []

        gc_recs = await client.get("/api/v1/students/me/recommendations", headers=ctx["s_gc_headers"])
        assert gc_recs.status_code == 200
        assert gc_recs.json() == []

        gc_eval = await client.post("/api/v1/students/me/recommendations/evaluate", headers=ctx["s_gc_headers"])
        assert gc_eval.status_code == 200
        assert gc_eval.json()["recommendations_created"] == 0

        # 2. Seed >= 3 old practice answers (> 3 days ago) for GE student with NO recent prediction
        practice = await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Práctica Histórica GE",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"]), str(ctx["sec_gc_id"])],
                "question_ids": [str(ctx["q_ids"][0]), str(ctx["q_ids"][1]), str(ctx["q_ids"][2])],
                "activity_type": "practice",
            },
        )
        old_ts = datetime.now(UTC) - timedelta(days=10)
        async with pool.acquire() as conn:
            att_id = uuid.uuid4()
            await conn.execute(
                """
                INSERT INTO quiz_attempts (id, tenant_id, enrollment_id, activity_id, student_id, attempt_number, status, origin, score, total_questions, correct_answers, started_at, completed_at)
                VALUES ($1, $2, $3, $4, $5, 1, 'completed'::attempt_status_enum, 'direct'::learning_origin_enum, 0.0, 3, 0, $6, $6);
                """,
                att_id,
                ctx["tenant_id"],
                ctx["enr_ge_id"],
                uuid.UUID(practice["id"]),
                ctx["student_ge_id"],
                old_ts,
            )
            for idx in range(3):
                await conn.execute(
                    """
                    INSERT INTO answer_events (id, tenant_id, attempt_id, student_id, activity_id, question_id, knowledge_component_id, selected_option_id, is_correct, response_time_seconds, idempotency_key, event_timestamp)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, 12.0, $9, $10);
                    """,
                    uuid.uuid4(),
                    ctx["tenant_id"],
                    att_id,
                    ctx["student_ge_id"],
                    uuid.UUID(practice["id"]),
                    ctx["q_ids"][idx],
                    ctx["kc1_id"],
                    ctx["bad_opts"][idx],
                    uuid.uuid4(),
                    old_ts + timedelta(minutes=idx),
                )

        # Opening GE dashboard triggers temporal decay refresh and snapshots p_now / p_168h / threshold_used
        ge_dash = await client.get("/api/v1/students/me/dashboard", headers=ctx["s_ge_headers"])
        assert ge_dash.status_code == 200
        plan = ge_dash.json()["learning_plan"]
        assert len(plan) == 1
        assert plan[0]["p_now"] is not None
        assert plan[0]["threshold_used"] is not None

        # Activating section quarantine hides recommendations and blocks practice start
        async with pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE sections
                SET quarantine_start_at = now() - interval '1 hour',
                    quarantine_end_at = now() + interval '6 days'
                WHERE id = $1;
                """,
                ctx["sec_ge_id"],
            )
        q_dash = await client.get("/api/v1/students/me/dashboard", headers=ctx["s_ge_headers"])
        assert q_dash.status_code == 200
        assert q_dash.json()["quarantine_active"] is True
        assert q_dash.json()["plan_state"] == "quarantine_active"
        assert q_dash.json()["learning_plan"] == []

        blocked_start = await client.post(
            f"/api/v1/students/me/activities/{practice['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        assert blocked_start.status_code == 422
        assert blocked_start.json()["code"] == "QUARANTINE_ACTIVE"


@pytest.mark.asyncio
async def test_phase1_relearning_cycle_timer_and_research_exports(phase1_ctx: dict[str, Any]) -> None:
    ctx = phase1_ctx
    pool = ctx["pool"]
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Publish O1, O2, and relearning (disjoint pools)
        o1 = await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Post-test Inmediato O1",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][3])],
                "activity_type": "immediate_assessment",
                "time_limit_minutes": 10,
            },
        )
        o2 = await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Post-test Diferido O2",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][4])],
                "activity_type": "delayed_assessment",
            },
        )
        relearn = await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Reaprendizaje HE3",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][5]), str(ctx["q_ids"][6])],
                "activity_type": "relearning",
                "max_attempts": 5,
                "mastery_criterion_percent": 80.0,
            },
        )

        # Complete O1 (100%) — adaptation must stay not_applicable
        s_o1 = await client.post(
            f"/api/v1/students/me/activities/{o1['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        att_o1 = s_o1.json()["attempt_id"]
        assert (
            await client.post(
                f"/api/v1/students/me/attempts/{att_o1}/answers",
                headers=ctx["s_ge_headers"],
                json={
                    "question_id": str(ctx["q_ids"][3]),
                    "selected_option_id": str(ctx["ok_opts"][3]),
                    "response_time_seconds": 6.0,
                    "idempotency_key": str(uuid.uuid4()),
                },
            )
        ).status_code == 201
        sub_o1 = await client.post(f"/api/v1/students/me/attempts/{att_o1}/submit", headers=ctx["s_ge_headers"])
        assert sub_o1.status_code == 200
        assert sub_o1.json()["adaptation"]["status"] == "not_applicable"

        # Complete O2 (0%) — adaptation must stay not_applicable
        s_o2 = await client.post(
            f"/api/v1/students/me/activities/{o2['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        att_o2 = s_o2.json()["attempt_id"]
        assert (
            await client.post(
                f"/api/v1/students/me/attempts/{att_o2}/answers",
                headers=ctx["s_ge_headers"],
                json={
                    "question_id": str(ctx["q_ids"][4]),
                    "selected_option_id": str(ctx["bad_opts"][4]),
                    "response_time_seconds": 9.0,
                    "idempotency_key": str(uuid.uuid4()),
                },
            )
        ).status_code == 201
        sub_o2 = await client.post(f"/api/v1/students/me/attempts/{att_o2}/submit", headers=ctx["s_ge_headers"])
        assert sub_o2.status_code == 200
        assert sub_o2.json()["adaptation"]["status"] == "not_applicable"

        # Relearning attempt 1: 50% (< 80%) -> can_retry=True
        r1 = await client.post(
            f"/api/v1/students/me/activities/{relearn['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        r1_id = r1.json()["attempt_id"]
        for qi, opt in [(5, ctx["ok_opts"][5]), (6, ctx["bad_opts"][6])]:
            await client.post(
                f"/api/v1/students/me/attempts/{r1_id}/answers",
                headers=ctx["s_ge_headers"],
                json={
                    "question_id": str(ctx["q_ids"][qi]),
                    "selected_option_id": str(opt),
                    "response_time_seconds": 5.0,
                    "idempotency_key": str(uuid.uuid4()),
                },
            )
        sub_r1 = await client.post(f"/api/v1/students/me/attempts/{r1_id}/submit", headers=ctx["s_ge_headers"])
        assert sub_r1.status_code == 200
        assert sub_r1.json()["relearning_status"]["criterion_met"] is False
        assert sub_r1.json()["relearning_status"]["can_retry"] is True
        assert sub_r1.json()["adaptation"]["status"] == "not_applicable"

        # Relearning attempt 2: 100% (>= 80%) -> criterion_met=True, can_retry=False
        r2 = await client.post(
            f"/api/v1/students/me/activities/{relearn['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        r2_id = r2.json()["attempt_id"]
        for qi, opt in [(5, ctx["ok_opts"][5]), (6, ctx["ok_opts"][6])]:
            await client.post(
                f"/api/v1/students/me/attempts/{r2_id}/answers",
                headers=ctx["s_ge_headers"],
                json={
                    "question_id": str(ctx["q_ids"][qi]),
                    "selected_option_id": str(opt),
                    "response_time_seconds": 4.0,
                    "idempotency_key": str(uuid.uuid4()),
                },
            )
        sub_r2 = await client.post(f"/api/v1/students/me/attempts/{r2_id}/submit", headers=ctx["s_ge_headers"])
        assert sub_r2.status_code == 200
        assert sub_r2.json()["relearning_status"]["criterion_met"] is True
        assert sub_r2.json()["relearning_status"]["can_retry"] is False
        assert sub_r2.json()["relearning_status"]["attempts_used"] == 2

        # Attempt 3 blocked with 409 RELEARNING_CRITERION_ALREADY_MET
        r3 = await client.post(
            f"/api/v1/students/me/activities/{relearn['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        assert r3.status_code == 409
        assert r3.json()["code"] == "RELEARNING_CRITERION_ALREADY_MET"

        # Time limit enforcement check
        timed = await _create_and_publish(
            client,
            ctx["t_ge_headers"],
            {
                "title": "Examen con Tiempo",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["sec_ge_id"])],
                "question_ids": [str(ctx["q_ids"][7])],
                "activity_type": "summative",
                "time_limit_minutes": 1,
            },
        )
        t_start = await client.post(
            f"/api/v1/students/me/activities/{timed['id']}/attempts",
            headers=ctx["s_ge_headers"],
        )
        t_att_id = uuid.UUID(t_start.json()["attempt_id"])
        async with pool.acquire() as conn:
            await conn.execute(
                "UPDATE quiz_attempts SET started_at = now() - interval '5 minutes' WHERE id = $1;",
                t_att_id,
            )
        late_ans = await client.post(
            f"/api/v1/students/me/attempts/{t_att_id}/answers",
            headers=ctx["s_ge_headers"],
            json={
                "question_id": str(ctx["q_ids"][7]),
                "selected_option_id": str(ctx["ok_opts"][7]),
                "response_time_seconds": 3.0,
                "idempotency_key": str(uuid.uuid4()),
            },
        )
        assert late_ans.status_code == 409
        assert late_ans.json()["code"] == "TIME_LIMIT_EXCEEDED"

        # Research exports (JSON + CSV, zero PII, teacher section scoping)
        logs_json = await client.get(
            "/api/v1/research/exports/interaction-logs?format=json",
            headers=ctx["res_headers"],
        )
        assert logs_json.status_code == 200
        assert logs_json.json()["pii_stripped"] is True
        assert logs_json.json()["row_count"] >= 5
        assert "SecretName" not in logs_json.text

        logs_csv = await client.get(
            "/api/v1/research/exports/interaction-logs?format=csv",
            headers=ctx["res_headers"],
        )
        assert logs_csv.status_code == 200
        assert "text/csv" in logs_csv.headers["content-type"]
        assert "SecretName" not in logs_csv.text

        ret_json = await client.get(
            "/api/v1/research/exports/retention-summary?format=json",
            headers=ctx["res_headers"],
        )
        assert ret_json.status_code == 200
        ge_rows = [r for r in ret_json.json()["rows"] if r["study_condition"] == "experimental"]
        assert len(ge_rows) == 1
        assert ge_rows[0]["immediate_score_o1"] == 100.0
        assert ge_rows[0]["delayed_score_o2"] == 0.0
        assert ge_rows[0]["absolute_retention_loss"] == 100.0
        assert ge_rows[0]["relearning_criterion_met"] is True
        assert ge_rows[0]["relearning_attempts_to_criterion"] == 2

        # Teacher GC must only see GC section rows in exports
        gc_only = await client.get(
            "/api/v1/research/exports/retention-summary?format=json",
            headers=ctx["t_gc_headers"],
        )
        assert gc_only.status_code == 200
        assert all(r["study_condition"] == "control_no_platform" for r in gc_only.json()["rows"])

        # Student forbidden from research exports
        s_forbid = await client.get(
            "/api/v1/research/exports/retention-summary",
            headers=ctx["s_ge_headers"],
        )
        assert s_forbid.status_code == 403
