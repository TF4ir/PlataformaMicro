"""R4.4 End-to-End Integration, Experimental Design & Lambda Readiness Tests.

Covers:
1. AWS Lambda packaging & production safety:
   - Required dependencies (pypdf, python-pptx, python-multipart) in pyproject.toml.
   - Dockerfile.lambda copies /app/ml/artifacts & template.yaml documents LLM env params.
   - Missing LLM provider or missing API key in ENVIRONMENT='production' fails cleanly
     with 503 CONTENT_GENERATION_UNAVAILABLE (never serves mock questions to production teachers).
2. Calibrated-DAS3H + AdaptationEngine in ENVIRONMENT='production' (`SYNTHETIC_TEST_MODE`):
   - Emits recommendations with selection_method='predictive_model',
     model_version='calibrated-das3h-2.0.0', non-null predicted_forgetting_time_seconds,
     and persists valid prediction lineage without degrading to rule_based_fallback.
3. Full Prototype E2E Cycle (Teacher -> AI/PPTX -> Microcontent w/ youtube-nocookie ->
   Practice vs Delayed Assessment isolation -> Student prediction -> Start/Exposure/Quiz/Submit ->
   Teacher Analytics & Experimental Breakdown with zero PII).
"""

from __future__ import annotations

import io
import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import asyncpg
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from httpx import ASGITransport, AsyncClient
from pptx import Presentation

import app.core.auth as auth_mod
from app.adaptation.adaptation_engine import AdaptationEngine
from app.content_generation.dependencies import get_question_generation_service
from app.content_generation.exceptions import ContentGenerationError
from app.content_generation.providers.factory import get_llm_provider
from app.content_generation.providers.mock_provider import (
    MockQuestionGenerationProvider,
)
from app.content_generation.services.question_generation_service import (
    QuestionGenerationService,
)
from app.core.config import settings
from app.main import app
from app.prediction.inference_service import RetentionInferenceService
from app.schemas.prediction import ModelAvailabilityStatus

REPO_ROOT = Path(__file__).resolve().parents[3]
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/plataformamicro_test",
)


_TEST_EC_PRIVATE_KEY = ec.generate_private_key(ec.SECP256R1())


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
    if settings.ENVIRONMENT.lower() == "production":
        return jwt.encode(payload, _TEST_EC_PRIVATE_KEY, algorithm="ES256", headers={"kid": "r44-key"})
    return jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")


def _build_pptx_bytes(title: str, body: str, notes: str) -> bytes:
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    if slide.shapes.title:
        slide.shapes.title.text = title
    if len(slide.placeholders) > 1:
        slide.placeholders[1].text = body
    notes_tf = slide.notes_slide.notes_text_frame
    if notes_tf is not None:
        notes_tf.text = notes
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


@pytest.fixture
def restore_runtime_settings():
    orig_env = settings.ENVIRONMENT
    orig_llm_provider = settings.LLM_PROVIDER
    orig_allow_mock = settings.ALLOW_MOCK_LLM_IN_PRODUCTION
    orig_gemini_key = settings.GEMINI_API_KEY
    orig_openai_key = settings.OPENAI_API_KEY
    yield
    settings.ENVIRONMENT = orig_env
    settings.LLM_PROVIDER = orig_llm_provider
    settings.ALLOW_MOCK_LLM_IN_PRODUCTION = orig_allow_mock
    settings.GEMINI_API_KEY = orig_gemini_key
    settings.OPENAI_API_KEY = orig_openai_key


@pytest.fixture
async def r44_context(restore_runtime_settings):
    """Provision an isolated tenant, teacher, enrolled student, course, section, unit, and KC."""
    import app.content_generation.infrastructure.database as db_mod

    pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5)
    db_mod._POOL = pool

    tenant_id = uuid.uuid4()
    teacher_id = uuid.uuid4()
    student_id = uuid.uuid4()
    student_pseudo = uuid.uuid4()
    course_id = uuid.uuid4()
    section_id = uuid.uuid4()
    unit_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    seed_q_ids = [uuid.uuid4() for _ in range(3)]
    seed_opt_ids = [uuid.uuid4() for _ in range(3)]
    seed_wrong_opt_ids = [uuid.uuid4() for _ in range(3)]

    async with pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3);",
            tenant_id,
            "Colegio Piloto R4.4",
            f"r44-{tenant_id.hex[:8]}",
        )
        for uid, code, name, role in [
            (teacher_id, f"DOC-{teacher_id.hex[:6]}", "Docente R4.4", "teacher"),
            (student_id, f"EST-{student_id.hex[:6]}", "Estudiante Seudonimo R4.4", "student"),
        ]:
            await conn.execute(
                "INSERT INTO auth.users (id, email) VALUES ($1, $2);",
                uid,
                f"{code.lower()}@example.invalid",
            )
            await conn.execute(
                "INSERT INTO profiles (id, tenant_id, student_code, full_name, role) VALUES ($1, $2, $3, $4, $5::user_role);",
                uid,
                tenant_id,
                code,
                name,
                role,
            )

        await conn.execute(
            "INSERT INTO courses (id, tenant_id, code, name, is_active) VALUES ($1, $2, $3, 'Biología Adaptativa', true);",
            course_id,
            tenant_id,
            f"BIO-{course_id.hex[:6]}",
        )
        await conn.execute(
            "INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES ($1, $2, $3, $4, '5.° A Piloto');",
            section_id,
            tenant_id,
            course_id,
            teacher_id,
        )
        enrollment_id = uuid.uuid4()
        await conn.execute(
            "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5);",
            enrollment_id,
            tenant_id,
            student_id,
            section_id,
            student_pseudo,
        )
        await conn.execute(
            "INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES ($1, $2, $3, 'Metabolismo Celular', 1);",
            unit_id,
            tenant_id,
            course_id,
        )
        await conn.execute(
            "INSERT INTO knowledge_components (id, tenant_id, unit_id, name, difficulty_prior, is_active) VALUES ($1, $2, $3, 'Fotosíntesis oxigénica', 0.650, true);",
            kc_id,
            tenant_id,
            unit_id,
        )

        # Baseline diagnostic questions (so student can satisfy >=3 retrieval attempts before adaptive cycle)
        for idx in range(3):
            await conn.execute(
                """
                INSERT INTO questions (id, tenant_id, knowledge_component_id, question_text, question_type, explanation, difficulty, is_active, created_by)
                VALUES ($1, $2, $3, $4, 'multiple_choice', 'Explicación diagnóstica.', 0.650, true, $5);
                """,
                seed_q_ids[idx],
                tenant_id,
                kc_id,
                f"Pregunta diagnóstica {idx + 1} sobre fotosíntesis",
                teacher_id,
            )
            await conn.execute(
                "INSERT INTO question_options (id, question_id, option_text, is_correct, order_index) VALUES ($1, $2, 'Opción correcta', true, 1), ($3, $2, 'Distractor', false, 2);",
                seed_opt_ids[idx],
                seed_q_ids[idx],
                seed_wrong_opt_ids[idx],
            )

    try:
        yield {
            "pool": pool,
            "tenant_id": tenant_id,
            "teacher_id": teacher_id,
            "student_id": student_id,
            "student_pseudo": student_pseudo,
            "enrollment_id": enrollment_id,
            "course_id": course_id,
            "section_id": section_id,
            "unit_id": unit_id,
            "kc_id": kc_id,
            "seed_q_ids": seed_q_ids,
            "seed_wrong_opt_ids": seed_wrong_opt_ids,
        }
    finally:
        app.dependency_overrides.pop(get_question_generation_service, None)
        async with pool.acquire() as conn:
            has_immutable = await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM answer_events WHERE tenant_id = $1);",
                tenant_id,
            )
            # Remove test drafts and canonical questions created from drafts (unreferenced by answer_events)
            # so other test modules doing global draft/question cleanup never hit FK constraints.
            await conn.execute(
                """
                DELETE FROM activity_questions
                WHERE question_id IN (
                    SELECT id FROM questions
                    WHERE tenant_id = $1 AND source_draft_id IS NOT NULL
                );
                """,
                tenant_id,
            )
            await conn.execute(
                """
                DELETE FROM question_options
                WHERE question_id IN (
                    SELECT id FROM questions
                    WHERE tenant_id = $1 AND source_draft_id IS NOT NULL
                );
                """,
                tenant_id,
            )
            await conn.execute(
                "DELETE FROM questions WHERE tenant_id = $1 AND source_draft_id IS NOT NULL;",
                tenant_id,
            )
            await conn.execute("DELETE FROM question_drafts WHERE tenant_id = $1;", tenant_id)
            await conn.execute("DELETE FROM content_generation_jobs WHERE tenant_id = $1;", tenant_id)
            if not has_immutable:
                await conn.execute("DELETE FROM recommendations WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM predictions WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM student_knowledge_states WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM activity_sections WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM activity_questions WHERE activity_id IN (SELECT id FROM activities WHERE tenant_id = $1);", tenant_id)
                await conn.execute("DELETE FROM activities WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM microcontents WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM question_options WHERE question_id IN (SELECT id FROM questions WHERE tenant_id = $1);", tenant_id)
                await conn.execute("DELETE FROM questions WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM knowledge_components WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM units WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM enrollments WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM sections WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM courses WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM profiles WHERE tenant_id = $1;", tenant_id)
                await conn.execute("DELETE FROM auth.users WHERE id = ANY($1::uuid[]);", [teacher_id, student_id])
                await conn.execute("DELETE FROM tenants WHERE id = $1;", tenant_id)
        await pool.close()
        db_mod._POOL = None


def test_r44_lambda_packaging_and_llm_production_safety(restore_runtime_settings):
    """Verify Lambda container manifest, artifact presence, and production LLM key guard."""
    pyproject_text = (REPO_ROOT / "services/ml-api/pyproject.toml").read_text(encoding="utf-8")
    for pkg in ("pypdf", "python-pptx", "python-multipart"):
        assert pkg in pyproject_text, f"Missing dependency '{pkg}' in services/ml-api/pyproject.toml"

    dockerfile_text = (REPO_ROOT / "services/ml-api/Dockerfile.lambda").read_text(encoding="utf-8")
    assert "COPY ml /app/ml" in dockerfile_text
    assert "MODEL_ARTIFACTS_DIR=/app/ml/artifacts" in dockerfile_text

    assert (REPO_ROOT / "ml/artifacts/active_model/metadata.json").is_file()
    assert (REPO_ROOT / "ml/artifacts/active_model/weights.json").is_file()

    template_text = (REPO_ROOT / "deploy/aws/template.yaml").read_text(encoding="utf-8")
    for var_name in ("LLM_PROVIDER", "GEMINI_API_KEY", "OPENAI_API_KEY", "ALLOW_MOCK_LLM_IN_PRODUCTION"):
        assert var_name in template_text, f"Missing '{var_name}' in deploy/aws/template.yaml"

    # Production without LLM key / with default mock -> clean 503 CONTENT_GENERATION_UNAVAILABLE
    settings.ENVIRONMENT = "production"
    settings.ALLOW_MOCK_LLM_IN_PRODUCTION = False

    with patch.dict(os.environ, {"ENVIRONMENT": "production", "LLM_PROVIDER": "mock"}, clear=False):
        with pytest.raises(ContentGenerationError) as exc_mock:
            get_llm_provider()
        assert exc_mock.value.status_code == 503
        assert exc_mock.value.code == "CONTENT_GENERATION_UNAVAILABLE"

    with patch.dict(os.environ, {"ENVIRONMENT": "production", "LLM_PROVIDER": "gemini", "GEMINI_API_KEY": ""}, clear=False):
        settings.GEMINI_API_KEY = ""
        with pytest.raises(ContentGenerationError) as exc_gem:
            get_llm_provider()
        assert exc_gem.value.status_code == 503
        assert exc_gem.value.code == "CONTENT_GENERATION_UNAVAILABLE"

    # Configured API key in production selects real provider class cleanly
    with patch.dict(os.environ, {"ENVIRONMENT": "production", "LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-gemini-key"}, clear=False):
        provider = get_llm_provider()
        assert provider.provider_name == "gemini"


@pytest.mark.asyncio
async def test_r44_llm_production_http_503_when_unconfigured(r44_context, monkeypatch):
    """HTTP /jobs/from-text returns 503 CONTENT_GENERATION_UNAVAILABLE when production has no real LLM key."""
    ctx = r44_context
    settings.ENVIRONMENT = "production"
    settings.ALLOW_MOCK_LLM_IN_PRODUCTION = False
    monkeypatch.setattr(
        auth_mod,
        "_get_jwks_signing_key",
        lambda _token: SimpleNamespace(key=_TEST_EC_PRIVATE_KEY.public_key()),
    )
    t_jwt = _create_jwt(ctx["teacher_id"], ctx["tenant_id"], "teacher", "doc@example.invalid")

    with patch.dict(os.environ, {"ENVIRONMENT": "production", "LLM_PROVIDER": "mock"}, clear=False):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.post(
                "/api/v1/content-generation/jobs/from-text",
                headers={"Authorization": f"Bearer {t_jwt}"},
                json={
                    "knowledge_component_id": str(ctx["kc_id"]),
                    "source_text": (
                        "La fotosíntesis oxigénica utiliza luz solar para convertir agua y dióxido de carbono "
                        "en carbohidratos liberando oxígeno molecular hacia la atmósfera terrestre."
                    ),
                },
            )
            assert res.status_code == 503
            assert res.json()["code"] == "CONTENT_GENERATION_UNAVAILABLE"


@pytest.mark.asyncio
async def test_r44_adaptation_engine_production_synthetic_test_mode(r44_context):
    """In ENVIRONMENT='production' with Calibrated-DAS3H, AdaptationEngine emits predictive_model (never rule_based_fallback)."""
    ctx = r44_context
    pool = ctx["pool"]
    settings.ENVIRONMENT = "production"

    # Publish practice + delayed_assessment activities and a published microcontent for KC
    practice_id = uuid.uuid4()
    delayed_id = uuid.uuid4()
    mc_id = uuid.uuid4()
    now = datetime.now(UTC)

    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO microcontents (id, tenant_id, knowledge_component_id, title, content_type, content_body, estimated_duration_seconds, created_by, is_published)
            VALUES ($1, $2, $3, 'Repaso de Fotosíntesis', 'text_summary', '{"summary": "Fase luminosa y ciclo de Calvin."}'::jsonb, 180, $4, true);
            """,
            mc_id,
            ctx["tenant_id"],
            ctx["kc_id"],
            ctx["teacher_id"],
        )
        await conn.execute(
            """
            INSERT INTO activities (id, tenant_id, course_id, title, activity_type, status, feedback_policy, is_active, created_by, published_at)
            VALUES
            ($1, $3, $4, 'Práctica Fotosíntesis', 'practice'::activity_type_enum, 'published'::activity_status_enum, 'immediate_with_explanation'::feedback_policy_enum, true, $5, now()),
            ($2, $3, $4, 'Post-test Diferido 7d', 'delayed_assessment'::activity_type_enum, 'published'::activity_status_enum, 'upon_completion'::feedback_policy_enum, true, $5, now());
            """,
            practice_id,
            delayed_id,
            ctx["tenant_id"],
            ctx["course_id"],
            ctx["teacher_id"],
        )
        for aid in (practice_id, delayed_id):
            await conn.execute(
                "INSERT INTO activity_sections (tenant_id, activity_id, section_id) VALUES ($1, $2, $3);",
                ctx["tenant_id"],
                aid,
                ctx["section_id"],
            )
            await conn.execute(
                "INSERT INTO activity_questions (activity_id, question_id, order_index) VALUES ($1, $2, 1);",
                aid,
                ctx["seed_q_ids"][0],
            )

        # Insert >= 3 historical incorrect retrieval attempts 10 days ago on practice_id
        # (never delayed_id, which is strictly quarantined from ML history)
        att_id = uuid.uuid4()
        await conn.execute(
            """
            INSERT INTO quiz_attempts (id, tenant_id, enrollment_id, activity_id, student_id, attempt_number, status, origin, score, total_questions, correct_answers, started_at, completed_at)
            VALUES ($1, $2, $3, $4, $5, 1, 'completed'::attempt_status_enum, 'diagnostic'::learning_origin_enum, 0.0, 3, 0, $6, $6);
            """,
            att_id,
            ctx["tenant_id"],
            ctx["enrollment_id"],
            practice_id,
            ctx["student_id"],
            now - timedelta(days=10),
        )
        for idx in range(3):
            await conn.execute(
                """
                INSERT INTO answer_events (id, tenant_id, attempt_id, student_id, activity_id, question_id, knowledge_component_id, selected_option_id, is_correct, response_time_seconds, idempotency_key, event_timestamp)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, 14.0, $9, $10);
                """,
                uuid.uuid4(),
                ctx["tenant_id"],
                att_id,
                ctx["student_id"],
                practice_id,
                ctx["seed_q_ids"][idx],
                ctx["kc_id"],
                ctx["seed_wrong_opt_ids"][idx],
                uuid.uuid4(),
                now - timedelta(days=10 - idx),
            )

    inference = RetentionInferenceService()
    profile = await inference.get_student_retention_profile(
        pool=pool,
        student_id=ctx["student_id"],
        tenant_id=ctx["tenant_id"],
        tau=0.650,
        persist_predictions=True,
    )
    assert profile.status == ModelAvailabilityStatus.SYNTHETIC_TEST_MODE
    assert len(profile.kcs) == 1
    assert profile.kcs[0].model_name == "Calibrated-DAS3H"
    assert profile.kcs[0].canonical_model_version == "calibrated-das3h-2.0.0"
    assert profile.kcs[0].predicted_forgetting_time_seconds is not None

    engine = AdaptationEngine()
    eval_resp = await engine.evaluate_and_generate_recommendations(
        pool=pool,
        student_id=ctx["student_id"],
        tenant_id=ctx["tenant_id"],
        retention_predictions=profile.kcs,
        tau=0.650,
    )
    assert eval_resp.recommendations_created == 1
    decision = eval_resp.decisions[0]
    assert decision.decision == "recommended"
    assert decision.selection_method is not None
    assert decision.selection_method.value == "predictive_model"
    assert decision.model_version == "calibrated-das3h-2.0.0"
    assert decision.predicted_forgetting_time_seconds is not None

    active_recs = await engine.get_active_recommendations(
        pool=pool,
        student_id=ctx["student_id"],
        tenant_id=ctx["tenant_id"],
    )
    assert len(active_recs) == 1
    rec = active_recs[0]
    assert rec.selection_method.value == "predictive_model"
    assert rec.model_version == "calibrated-das3h-2.0.0"
    assert rec.predicted_forgetting_time_seconds is not None
    assert rec.requires_quiz is True
    assert rec.linked_activity_id == practice_id
    assert rec.linked_activity_id != delayed_id


@pytest.mark.asyncio
async def test_r44_full_prototype_e2e_teacher_to_student_cycle(r44_context, monkeypatch):
    """End-to-end journey: Teacher PPTX -> drafts -> approve -> practice & delayed_assessment -> microcontent video -> student inference -> announcement -> review & quiz -> teacher analytics."""
    ctx = r44_context
    pool = ctx["pool"]
    settings.ENVIRONMENT = "production"
    monkeypatch.setattr(
        auth_mod,
        "_get_jwks_signing_key",
        lambda _token: SimpleNamespace(key=_TEST_EC_PRIVATE_KEY.public_key()),
    )
    t_jwt = _create_jwt(ctx["teacher_id"], ctx["tenant_id"], "teacher", "doc@example.invalid")
    s_jwt = _create_jwt(ctx["student_id"], ctx["tenant_id"], "student", "est@example.invalid")
    t_headers = {"Authorization": f"Bearer {t_jwt}"}
    s_headers = {"Authorization": f"Bearer {s_jwt}"}

    # Override LLM generation dependency safely with deterministic Mock provider
    app.dependency_overrides[get_question_generation_service] = (
        lambda: QuestionGenerationService(provider=MockQuestionGenerationProvider())
    )

    pptx_bytes = _build_pptx_bytes(
        "Fotosíntesis Oxigénica",
        "La fase luminosa ocurre en las membranas tilacoides del cloroplasto produciendo ATP y NADPH mediante fotólisis del agua.",
        "Nota docente: recordar el rol de los tilacoides y el ciclo de Calvin.",
    )

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Teacher uploads PPTX -> generates draft in quarantine -> edits & approves
        gen_res = await client.post(
            "/api/v1/content-generation/jobs/from-file",
            headers=t_headers,
            files={
                "file": (
                    "fotosintesis_clase.pptx",
                    pptx_bytes,
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                )
            },
            data={
                "knowledge_component_id": str(ctx["kc_id"]),
                "course_id": str(ctx["course_id"]),
                "question_count": "1",
            },
        )
        assert gen_res.status_code == 201, gen_res.text
        draft_id = gen_res.json()["drafts"][0]["id"]

        approve_res = await client.post(
            f"/api/v1/content-generation/drafts/{draft_id}/approve",
            headers=t_headers,
            json={"knowledge_component_id": str(ctx["kc_id"])},
        )
        assert approve_res.status_code == 200, approve_res.text
        approved_q_id = uuid.UUID(approve_res.json()["approved_question_id"])

        manual_q_res = await client.post(
            "/api/v1/content-generation/questions",
            headers=t_headers,
            json={
                "knowledge_component_id": str(ctx["kc_id"]),
                "question_text": "¿En qué estructura del cloroplasto ocurre la fase luminosa?",
                "options": [
                    {"text": "Membrana de los tilacoides", "is_correct": True},
                    {"text": "Matriz mitocondrial externa", "is_correct": False},
                    {"text": "Cisternas del aparato de Golgi", "is_correct": False},
                ],
                "explanation": "La fase luminosa fotosintética ocurre en los tilacoides del cloroplasto.",
                "difficulty": 0.5,
            },
        )
        assert manual_q_res.status_code == 201, manual_q_res.text
        manual_q_id = uuid.UUID(manual_q_res.json()["id"])

        # 2. Teacher creates & publishes BOTH a delayed_assessment (with approved AI draft) AND a practice quiz (with manual question)
        delayed_create = await client.post(
            "/api/v1/activities",
            headers=t_headers,
            json={
                "title": "Evaluación Diferida 7 días",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["section_id"])],
                "question_ids": [str(approved_q_id)],
                "activity_type": "delayed_assessment",
            },
        )
        assert delayed_create.status_code == 201, delayed_create.text
        delayed_id = delayed_create.json()["id"]
        assert (await client.post(f"/api/v1/activities/{delayed_id}/publish", headers=t_headers)).status_code == 200

        practice_create = await client.post(
            "/api/v1/activities",
            headers=t_headers,
            json={
                "title": "Práctica de Repaso Tilacoides",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["section_id"])],
                "question_ids": [str(manual_q_id)],
                "activity_type": "practice",
            },
        )
        assert practice_create.status_code == 201, practice_create.text
        practice_id = practice_create.json()["id"]
        assert (await client.post(f"/api/v1/activities/{practice_id}/publish", headers=t_headers)).status_code == 200

        # 3. Verify KC appears in no_content_available_kcs before microcontent exists
        dash_before = await client.get("/api/v1/teacher/dashboard", headers=t_headers)
        assert dash_before.status_code == 200
        gap_ids_before = {
            item["knowledge_component_id"]
            for item in dash_before.json()["adaptive_cycle"]["no_content_available_kcs"]
        }
        assert str(ctx["kc_id"]) in gap_ids_before

        # Teacher authors & publishes microcontent with validated youtube.com URL -> normalized to youtube-nocookie
        mc_create = await client.post(
            "/api/v1/microcontents",
            headers=t_headers,
            json={
                "knowledge_component_id": str(ctx["kc_id"]),
                "title": "Guía visual de la fotosíntesis",
                "content_type": "text_summary",
                "content_body": {
                    "summary": "La fase luminosa ocurre en los tilacoides y genera ATP y NADPH.",
                    "video_embed": {
                        "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        "duration_seconds": 180,
                    },
                },
                "estimated_duration_seconds": 240,
            },
        )
        assert mc_create.status_code == 201, mc_create.text
        mc_id = mc_create.json()["id"]
        assert mc_create.json()["video_embed"]["url"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
        assert (await client.post(f"/api/v1/microcontents/{mc_id}/publish", headers=t_headers)).status_code == 200

        dash_after = await client.get("/api/v1/teacher/dashboard", headers=t_headers)
        gap_ids_after = {
            item["knowledge_component_id"]
            for item in dash_after.json()["adaptive_cycle"]["no_content_available_kcs"]
        }
        assert str(ctx["kc_id"]) not in gap_ids_after

        # 4. Seed >= 3 baseline diagnostic retrieval attempts so Calibrated-DAS3H activates cleanly
        diag_create = await client.post(
            "/api/v1/activities",
            headers=t_headers,
            json={
                "title": "Diagnóstico Inicial Fotosíntesis",
                "course_id": str(ctx["course_id"]),
                "section_ids": [str(ctx["section_id"])],
                "question_ids": [str(q) for q in ctx["seed_q_ids"]],
                "activity_type": "diagnostic",
            },
        )
        assert diag_create.status_code == 201
        diag_id = diag_create.json()["id"]
        assert (await client.post(f"/api/v1/activities/{diag_id}/publish", headers=t_headers)).status_code == 200

        start_diag = await client.post(
            f"/api/v1/students/me/activities/{diag_id}/attempts",
            headers=s_headers,
            json={"origin": "diagnostic"},
        )
        assert start_diag.status_code == 201, start_diag.text
        diag_attempt_id = start_diag.json()["attempt_id"]
        for idx, qid in enumerate(ctx["seed_q_ids"]):
            ans_res = await client.post(
                f"/api/v1/students/me/attempts/{diag_attempt_id}/answers",
                headers=s_headers,
                json={
                    "question_id": str(qid),
                    "selected_option_id": str(ctx["seed_wrong_opt_ids"][idx]),
                    "response_time_seconds": 8.0,
                    "idempotency_key": str(uuid.uuid4()),
                },
            )
            assert ans_res.status_code == 201, ans_res.text

        submit_diag = await client.post(
            f"/api/v1/students/me/attempts/{diag_attempt_id}/submit",
            headers=s_headers,
        )
        assert submit_diag.status_code == 200, submit_diag.text

        # 5. Student reads global announcement feed -> sees active predictive_model recommendation linked to practice (not delayed)
        recs_res = await client.get("/api/v1/students/me/recommendations", headers=s_headers)
        assert recs_res.status_code == 200
        recs = recs_res.json()
        assert len(recs) == 1
        rec = recs[0]
        rec_id = rec["id"]
        assert rec["status"] == "pending"
        assert rec["selection_method"] == "predictive_model"
        assert rec["model_version"] == "calibrated-das3h-2.0.0"
        assert rec["predicted_forgetting_time_seconds"] is not None
        assert rec["requires_quiz"] is True
        assert rec["linked_activity_id"] == practice_id
        assert rec["linked_activity_id"] != delayed_id

        # 6. Student starts recommendation -> views microcontent (with youtube-nocookie) & records exposure -> completes practice quiz
        start_rec = await client.post(
            f"/api/v1/students/me/recommendations/{rec_id}/start",
            headers=s_headers,
            json={"idempotency_key": str(uuid.uuid4())},
        )
        assert start_rec.status_code == 200, start_rec.text
        assert start_rec.json()["status"] == "in_progress"
        assert start_rec.json()["linked_activity_id"] == practice_id

        mc_detail = await client.get(f"/api/v1/microcontents/{mc_id}", headers=s_headers)
        assert mc_detail.status_code == 200
        assert mc_detail.json()["video_embed"]["url"] == "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"

        exp_res = await client.post(
            f"/api/v1/microcontents/{mc_id}/exposures",
            headers=s_headers,
            json={
                "duration_seconds": 90.0,
                "completion_status": "completed",
                "exposure_type": "review_study",
                "origin": "recommendation",
                "recommendation_id": rec_id,
            },
        )
        assert exp_res.status_code == 201, exp_res.text

        # Resolve correct option for manual_q_id and complete practice quiz
        async with pool.acquire() as conn:
            correct_opt_id = await conn.fetchval(
                "SELECT id FROM question_options WHERE question_id = $1 AND is_correct = true LIMIT 1;",
                manual_q_id,
            )

        start_prac = await client.post(
            f"/api/v1/students/me/activities/{practice_id}/attempts",
            headers=s_headers,
            json={"origin": "recommendation", "recommendation_id": rec_id},
        )
        assert start_prac.status_code == 201, start_prac.text
        prac_attempt_id = start_prac.json()["attempt_id"]

        prac_ans = await client.post(
            f"/api/v1/students/me/attempts/{prac_attempt_id}/answers",
            headers=s_headers,
            json={
                "question_id": str(manual_q_id),
                "selected_option_id": str(correct_opt_id),
                "response_time_seconds": 12.5,
                "idempotency_key": str(uuid.uuid4()),
            },
        )
        assert prac_ans.status_code == 201

        submit_prac = await client.post(
            f"/api/v1/students/me/attempts/{prac_attempt_id}/submit",
            headers=s_headers,
        )
        assert submit_prac.status_code == 200, submit_prac.text
        submit_body = submit_prac.json()
        assert submit_body["recommendation_transition"]["previous_status"] == "in_progress"
        assert submit_body["recommendation_transition"]["current_status"] == "completed"
        assert submit_body["adaptation"]["status"] == "completed"

        db_att_status = await pool.fetchval(
            "SELECT adaptation_status::text FROM quiz_attempts WHERE id = $1;",
            uuid.UUID(prac_attempt_id),
        )
        assert db_att_status == "completed"

        # 7. Teacher inspects activity results + cohort reports with separated experimental breakdown & zero email/PII
        act_results = await client.get(f"/api/v1/activities/{practice_id}/results", headers=t_headers)
        assert act_results.status_code == 200
        assert act_results.json()["activity_type"] == "practice"
        assert act_results.json()["completed_attempts"] == 1

        reports_res = await client.get("/api/v1/teacher/reports", headers=t_headers)
        assert reports_res.status_code == 200
        reports_json = reports_res.json()
        breakdown_types = {item["activity_type"]: item for item in reports_json["activity_type_breakdown"]}
        assert "diagnostic" in breakdown_types
        assert "practice" in breakdown_types
        assert "delayed_assessment" in breakdown_types
        assert "@example.invalid" not in reports_res.text
        assert reports_json["adaptive_cycle"]["recommendations_by_status"]["completed"] == 1

        stu_detail_res = await client.get(
            f"/api/v1/teacher/students/{ctx['student_id']}",
            headers=t_headers,
        )
        assert stu_detail_res.status_code == 200
        assert "@example.invalid" not in stu_detail_res.text
        assert stu_detail_res.json()["observed_summary"]["completed_activities"] >= 2
