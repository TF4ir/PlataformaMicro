"""R4.2 Integration & Security Tests for Teacher Microcontent Authoring and Video Embeds.

Verifies:
1. Full teacher lifecycle: create draft -> edit -> attach/update/clear video embed -> publish ->
   visible to enrolled student and cleared from adaptive_cycle.no_content_available_kcs.
2. Strict teacher course-ownership & multi-tenant isolation (403 cross-course, 404 cross-tenant, 403 student mutations).
3. Privacy-enhanced & XSS-safe video URL validation (youtube-nocookie.com / player.vimeo.com only)
   and mandatory structured pedagogical text enforcement (422 for video-only / unsafe URLs / >600s video).
"""

from __future__ import annotations

import json
import os
import uuid
from datetime import UTC, datetime, timedelta

import asyncpg
import jwt
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import settings
from app.main import app

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/plataformamicro_test",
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
async def r42_context():
    """Provision two isolated tenants, two teachers with distinct courses, and enrolled student."""
    import app.content_generation.infrastructure.database as db_mod

    pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5)
    db_mod._POOL = pool

    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    teacher_1 = uuid.uuid4()
    teacher_2 = uuid.uuid4()
    teacher_b = uuid.uuid4()
    student_1 = uuid.uuid4()

    course_1 = uuid.uuid4()
    course_2 = uuid.uuid4()
    course_b = uuid.uuid4()
    sec_1 = uuid.uuid4()
    sec_2 = uuid.uuid4()
    sec_b = uuid.uuid4()
    unit_1 = uuid.uuid4()
    unit_2 = uuid.uuid4()
    unit_b = uuid.uuid4()
    kc_gap = uuid.uuid4()
    kc_other = uuid.uuid4()
    kc_b = uuid.uuid4()
    mc_other = uuid.uuid4()
    mc_empty_draft = uuid.uuid4()

    async with pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3), ($4, $5, $6);",
            tenant_a,
            "Colegio R4.2 A",
            f"r42-a-{tenant_a.hex[:8]}",
            tenant_b,
            "Colegio R4.2 B",
            f"r42-b-{tenant_b.hex[:8]}",
        )
        user_ids = [teacher_1, teacher_2, teacher_b, student_1]
        for uid, tid, code, name, role in [
            (teacher_1, tenant_a, f"DOC1-{teacher_1.hex[:6]}", "Docente Uno", "teacher"),
            (teacher_2, tenant_a, f"DOC2-{teacher_2.hex[:6]}", "Docente Dos", "teacher"),
            (teacher_b, tenant_b, f"DOCB-{teacher_b.hex[:6]}", "Docente B", "teacher"),
            (student_1, tenant_a, f"EST1-{student_1.hex[:6]}", "Estudiante Uno", "student"),
        ]:
            await conn.execute(
                "INSERT INTO auth.users (id, email) VALUES ($1, $2);",
                uid,
                f"{code.lower()}@r42.internal",
            )
            await conn.execute(
                "INSERT INTO profiles (id, tenant_id, student_code, full_name, role) VALUES ($1, $2, $3, $4, $5::user_role);",
                uid,
                tid,
                code,
                name,
                role,
            )

        await conn.execute(
            """
            INSERT INTO courses (id, tenant_id, code, name, is_active) VALUES
            ($1, $4, $6, 'Física R4.2', true),
            ($2, $4, $7, 'Historia R4.2', true),
            ($3, $5, $8, 'Química B', true);
            """,
            course_1,
            course_2,
            course_b,
            tenant_a,
            tenant_b,
            f"C1-{course_1.hex[:6]}",
            f"C2-{course_2.hex[:6]}",
            f"CB-{course_b.hex[:6]}",
        )

        await conn.execute(
            """
            INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES
            ($1, $4, $5, $7, '5.° A Física'),
            ($2, $4, $6, $8, '5.° B Historia'),
            ($3, $9, $10, $11, '5.° B Química');
            """,
            sec_1,
            sec_2,
            sec_b,
            tenant_a,
            course_1,
            course_2,
            teacher_1,
            teacher_2,
            tenant_b,
            course_b,
            teacher_b,
        )

        await conn.execute(
            "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5);",
            uuid.uuid4(),
            tenant_a,
            student_1,
            sec_1,
            uuid.uuid4(),
        )

        await conn.execute(
            """
            INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES
            ($1, $4, $5, 'Unidad 1', 1),
            ($2, $4, $6, 'Unidad 1', 1),
            ($3, $7, $8, 'Unidad 1', 1);
            """,
            unit_1,
            unit_2,
            unit_b,
            tenant_a,
            course_1,
            course_2,
            tenant_b,
            course_b,
        )

        await conn.execute(
            """
            INSERT INTO knowledge_components (id, tenant_id, unit_id, name, difficulty_prior, is_active) VALUES
            ($1, $4, $5, 'Cinemática MRUV', 0.45, true),
            ($2, $4, $6, 'Revolución Industrial', 0.50, true),
            ($3, $7, $8, 'Estequiometría B', 0.50, true);
            """,
            kc_gap,
            kc_other,
            kc_b,
            tenant_a,
            unit_1,
            unit_2,
            tenant_b,
            unit_b,
        )

        # Existing microcontent in teacher_2's course + a broken empty draft in teacher_1's course
        await conn.execute(
            """
            INSERT INTO microcontents (
                id, tenant_id, knowledge_component_id, title, content_type,
                content_body, estimated_duration_seconds, created_by, is_published
            ) VALUES (
                $1, $3, $4, 'Lectura Historia', 'text_summary',
                $5::jsonb, 180, $6, false
            ), (
                $2, $3, $7, 'Borrador Sin Texto', 'text_summary',
                $8::jsonb, 180, $9, false
            );
            """,
            mc_other,
            mc_empty_draft,
            tenant_a,
            kc_other,
            json.dumps({"summary": "Contenido de historia válido."}),
            teacher_2,
            kc_gap,
            json.dumps({"video_embed": {"url": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "provider": "youtube"}}),
            teacher_1,
        )

    yield {
        "pool": pool,
        "tenant_a": tenant_a,
        "tenant_b": tenant_b,
        "teacher_1": teacher_1,
        "teacher_2": teacher_2,
        "teacher_b": teacher_b,
        "student_1": student_1,
        "course_1": course_1,
        "kc_gap": kc_gap,
        "kc_other": kc_other,
        "kc_b": kc_b,
        "mc_other": mc_other,
        "mc_empty_draft": mc_empty_draft,
    }

    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM microcontents WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM knowledge_components WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM units WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM enrollments WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM sections WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM courses WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM profiles WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
        await conn.execute("DELETE FROM auth.users WHERE id = ANY($1::uuid[]);", user_ids)
        await conn.execute("DELETE FROM tenants WHERE id IN ($1, $2);", tenant_a, tenant_b)
    await pool.close()
    db_mod._POOL = None


@pytest.mark.asyncio
async def test_r4_2_full_teacher_lifecycle_clears_gap_and_renders_for_student(r42_context) -> None:
    ctx = r42_context
    t1_tok = _create_jwt(ctx["teacher_1"], ctx["tenant_a"], "teacher", "t1@r42.edu.pe")
    s1_tok = _create_jwt(ctx["student_1"], ctx["tenant_a"], "student", "s1@r42.edu.pe")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Confirm KC gap appears in teacher dashboard before publishing
        dash_before = await client.get(
            "/api/v1/teacher/dashboard",
            headers={"Authorization": f"Bearer {t1_tok}"},
        )
        assert dash_before.status_code == 200
        gaps_before = [
            g["knowledge_component_id"]
            for g in dash_before.json()["adaptive_cycle"]["no_content_available_kcs"]
        ]
        assert str(ctx["kc_gap"]) in gaps_before

        # 2. Teacher creates draft with YouTube watch URL + structured sections
        create_resp = await client.post(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={
                "knowledge_component_id": str(ctx["kc_gap"]),
                "title": "Aceleración constante en MRUV",
                "content_type": "text_summary",
                "estimated_duration_seconds": 240,
                "video_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s",
                "video_duration_seconds": 185,
                "content_body": {
                    "summary": "Análisis paso a paso del movimiento rectilíneo uniformemente variado.",
                    "sections": [
                        {
                            "id": 1,
                            "navTitle": "Ecuación",
                            "heading": "Velocidad y aceleración",
                            "tag": "Física",
                            "lead": "La aceleración mide la variación de velocidad por unidad de tiempo.",
                            "body": "Cuando la aceleración es constante, la velocidad cambia linealmente.",
                            "durationMinutes": 2,
                        }
                    ],
                },
                "is_published": False,
            },
        )
        assert create_resp.status_code == 201, create_resp.text
        created = create_resp.json()
        mc_id = created["id"]
        assert created["is_published"] is False
        assert created["video_embed"] == {
            "url": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
            "provider": "youtube",
            "duration_seconds": 185,
        }

        # Student cannot view draft yet
        stud_draft = await client.get(
            f"/api/v1/microcontents/{mc_id}",
            headers={"Authorization": f"Bearer {s1_tok}"},
        )
        assert stud_draft.status_code == 403

        # 3. Teacher lists drafts using is_published=false (scoped only to teacher_1 courses)
        drafts_resp = await client.get(
            "/api/v1/microcontents?is_published=false",
            headers={"Authorization": f"Bearer {t1_tok}"},
        )
        assert drafts_resp.status_code == 200
        draft_ids = {item["id"] for item in drafts_resp.json()}
        assert mc_id in draft_ids
        assert str(ctx["mc_other"]) not in draft_ids

        # 4. Teacher edits microcontent switching video to Vimeo and clearing duration -> normalized
        patch_vimeo = await client.patch(
            f"/api/v1/microcontents/{mc_id}",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={
                "title": "Aceleración y gráficas MRUV",
                "video_url": "https://vimeo.com/76979871",
                "video_duration_seconds": 120,
            },
        )
        assert patch_vimeo.status_code == 200, patch_vimeo.text
        assert patch_vimeo.json()["video_embed"] == {
            "url": "https://player.vimeo.com/video/76979871",
            "provider": "vimeo",
            "duration_seconds": 120,
        }

        # Clearing video with empty string strips video_embed cleanly
        patch_clear = await client.patch(
            f"/api/v1/microcontents/{mc_id}",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={"video_url": ""},
        )
        assert patch_clear.status_code == 200
        assert patch_clear.json()["video_embed"] is None

        # Restore YouTube Shorts URL before publishing
        patch_shorts = await client.patch(
            f"/api/v1/microcontents/{mc_id}",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={"video_url": "https://youtube.com/shorts/dQw4w9WgXcQ"},
        )
        assert patch_shorts.status_code == 200
        assert patch_shorts.json()["video_embed"]["url"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"

        # 5. Teacher publishes microcontent
        pub_resp = await client.post(
            f"/api/v1/microcontents/{mc_id}/publish",
            headers={"Authorization": f"Bearer {t1_tok}"},
        )
        assert pub_resp.status_code == 200, pub_resp.text
        assert pub_resp.json()["is_published"] is True

        # 6. Enrolled student can now list and read published microcontent with sanitized video_embed
        stud_list = await client.get(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {s1_tok}"},
        )
        assert stud_list.status_code == 200
        stud_ids = {item["id"] for item in stud_list.json()}
        assert mc_id in stud_ids
        assert str(ctx["mc_other"]) not in stud_ids
        assert str(ctx["mc_empty_draft"]) not in stud_ids

        stud_detail = await client.get(
            f"/api/v1/microcontents/{mc_id}",
            headers={"Authorization": f"Bearer {s1_tok}"},
        )
        assert stud_detail.status_code == 200
        assert stud_detail.json()["video_embed"]["url"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"

        # 7. Teacher dashboard gap is resolved immediately
        dash_after = await client.get(
            "/api/v1/teacher/dashboard",
            headers={"Authorization": f"Bearer {t1_tok}"},
        )
        assert dash_after.status_code == 200
        gaps_after = [
            g["knowledge_component_id"]
            for g in dash_after.json()["adaptive_cycle"]["no_content_available_kcs"]
        ]
        assert str(ctx["kc_gap"]) not in gaps_after


@pytest.mark.asyncio
async def test_r4_2_rbac_and_tenant_isolation_enforced(r42_context) -> None:
    ctx = r42_context
    t1_tok = _create_jwt(ctx["teacher_1"], ctx["tenant_a"], "teacher", "t1@r42.edu.pe")
    s1_tok = _create_jwt(ctx["student_1"], ctx["tenant_a"], "student", "s1@r42.edu.pe")

    valid_body = {
        "summary": "Texto pedagógico estructurado de respaldo.",
        "sections": [
            {
                "id": 1,
                "navTitle": "Base",
                "heading": "Concepto",
                "tag": "Tema",
                "lead": "Idea central.",
                "body": "Desarrollo suficiente.",
                "durationMinutes": 2,
            }
        ],
    }

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Teacher_1 creating on Teacher_2's course -> 403 Forbidden
        r_cross_course = await client.post(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={
                "knowledge_component_id": str(ctx["kc_other"]),
                "title": "Intento curso ajeno",
                "content_body": valid_body,
            },
        )
        assert r_cross_course.status_code == 403

        # Teacher_1 reading/editing/publishing Teacher_2's microcontent -> 403 Forbidden
        for method, url, kwargs in [
            ("GET", f"/api/v1/microcontents/{ctx['mc_other']}", {}),
            ("PATCH", f"/api/v1/microcontents/{ctx['mc_other']}", {"json": {"title": "Hack"}}),
            ("POST", f"/api/v1/microcontents/{ctx['mc_other']}/publish", {}),
        ]:
            resp = await client.request(
                method,
                url,
                headers={"Authorization": f"Bearer {t1_tok}"},
                **kwargs,
            )
            assert resp.status_code == 403, f"Expected 403 on {method} {url}, got {resp.status_code}"

        # Cross-tenant KC -> 404 Not Found (zero enumeration)
        r_cross_tenant = await client.post(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={
                "knowledge_component_id": str(ctx["kc_b"]),
                "title": "Intento otro tenant",
                "content_body": valid_body,
            },
        )
        assert r_cross_tenant.status_code == 404

        # Student attempting create / publish -> 403 Forbidden
        r_stud_create = await client.post(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {s1_tok}"},
            json={
                "knowledge_component_id": str(ctx["kc_gap"]),
                "title": "Estudiante creando",
                "content_body": valid_body,
            },
        )
        assert r_stud_create.status_code == 403

        r_stud_pub = await client.post(
            f"/api/v1/microcontents/{ctx['mc_empty_draft']}/publish",
            headers={"Authorization": f"Bearer {s1_tok}"},
        )
        assert r_stud_pub.status_code == 403


@pytest.mark.asyncio
async def test_r4_2_video_sanitization_and_mandatory_text_validation(r42_context) -> None:
    ctx = r42_context
    t1_tok = _create_jwt(ctx["teacher_1"], ctx["tenant_a"], "teacher", "t1@r42.edu.pe")

    valid_body = {
        "summary": "Resumen pedagógico obligatorio para consolidar aprendizaje.",
        "sections": [
            {
                "id": 1,
                "navTitle": "Clave",
                "heading": "Principio",
                "tag": "Concepto",
                "lead": "Explicación guiada del fenómeno.",
                "body": "Detalles y ejemplo numérico de apoyo.",
                "durationMinutes": 3,
            }
        ],
    }

    unsafe_urls = [
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://evil.example.com/embed/dQw4w9WgXcQ",
        "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
        "https://vimeo.com/not-numeric-id",
    ]

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for bad_url in unsafe_urls:
            resp = await client.post(
                "/api/v1/microcontents",
                headers={"Authorization": f"Bearer {t1_tok}"},
                json={
                    "knowledge_component_id": str(ctx["kc_gap"]),
                    "title": "Prueba seguridad video",
                    "video_url": bad_url,
                    "content_body": valid_body,
                },
            )
            assert resp.status_code == 422, f"Expected 422 for {bad_url}, got {resp.status_code}"

        # Excessive video duration (>600s) rejected with 422
        r_long_vid = await client.post(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={
                "knowledge_component_id": str(ctx["kc_gap"]),
                "title": "Video demasiado largo",
                "video_url": "https://youtu.be/dQw4w9WgXcQ",
                "video_duration_seconds": 900,
                "content_body": valid_body,
            },
        )
        assert r_long_vid.status_code == 422

        # Video-only creation without structured pedagogical text rejected with 422
        r_video_only = await client.post(
            "/api/v1/microcontents",
            headers={"Authorization": f"Bearer {t1_tok}"},
            json={
                "knowledge_component_id": str(ctx["kc_gap"]),
                "title": "Solo video sin texto",
                "video_url": "https://youtu.be/dQw4w9WgXcQ",
                "content_body": {"summary": "  ", "sections": []},
            },
        )
        assert r_video_only.status_code == 422

        # Pre-existing DB draft lacking pedagogical text cannot be published (422)
        r_pub_empty = await client.post(
            f"/api/v1/microcontents/{ctx['mc_empty_draft']}/publish",
            headers={"Authorization": f"Bearer {t1_tok}"},
        )
        assert r_pub_empty.status_code == 422
