"""R4.6C Gemini Provider Schema Fix, Secret Sanitization, and Actionable Error Mapping Tests."""

from __future__ import annotations

import os
import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from google.genai import errors as genai_errors
from httpx import ASGITransport, AsyncClient

from app.content_generation.dependencies import (
    get_database_pool,
    get_question_generation_service,
)
from app.content_generation.exceptions import (
    GenerationProviderError,
    ProviderAuthenticationError,
    ProviderModelUnavailableError,
    ProviderRateLimitError,
    ProviderResponseFormatError,
    ProviderTimeoutError,
)
from app.content_generation.providers.gemini_provider import (
    DEFAULT_GEMINI_MODEL_ID,
    GoogleGeminiQuestionGenerationProvider,
)
from app.content_generation.schemas.generated_questions import GenerationContext
from app.content_generation.services.question_generation_service import (
    QuestionGenerationService,
)
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings
from app.main import app

REPO_ROOT = Path(__file__).resolve().parents[3]


def _make_context() -> GenerationContext:
    return GenerationContext(
        job_id=str(uuid.uuid4()),
        tenant_id=str(uuid.uuid4()),
        target_num_questions=2,
        language="es",
        original_filename="guia.txt",
        document_type="pdf",
    )


def _make_teacher_user(teacher_id: uuid.UUID, tenant_id: uuid.UUID, course_id: uuid.UUID) -> AuthenticatedUser:
    return AuthenticatedUser(
        user_id=str(teacher_id),
        tenant_id=str(tenant_id),
        role="teacher",
        authorized_course_ids={str(course_id)},
    )


class _MockConn:
    def __init__(self, tenant_id: uuid.UUID, kc_id: uuid.UUID, course_id: uuid.UUID) -> None:
        self._tenant_id = tenant_id
        self._kc_id = kc_id
        self._course_id = course_id

    async def fetchrow(self, query: str, *args):
        if "FROM knowledge_components" in query:
            return {
                "id": self._kc_id,
                "name": "Termodinámica",
                "unit_id": uuid.uuid4(),
                "course_id": self._course_id,
            }
        return {"ok": 1}


class _MockPool:
    def __init__(self, conn: _MockConn) -> None:
        self._conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self._conn


def test_secret_and_model_sanitization_strips_whitespace_and_quotes() -> None:
    """Whitespace and accidental surrounding quotes are trimmed without exposing raw keys."""
    cfg = Settings(
        GEMINI_API_KEY='  "AIzaFakeKeyWithSpaces123" \n',
        OPENAI_API_KEY="  'sk-fake-123'  ",
        LLM_PROVIDER="  GEMINI ",
        LLM_MODEL_ID=" 'gemini-3.5-flash-lite' ",
    )
    assert cfg.GEMINI_API_KEY == "AIzaFakeKeyWithSpaces123"
    assert cfg.OPENAI_API_KEY == "sk-fake-123"
    assert cfg.LLM_PROVIDER == "gemini" or cfg.LLM_PROVIDER == "GEMINI"
    assert cfg.LLM_MODEL_ID == "gemini-3.5-flash-lite"

    with patch("app.content_generation.providers.gemini_provider.genai.Client") as mock_client_cls:
        provider = GoogleGeminiQuestionGenerationProvider(
            api_key="  'AIzaTrimmedKey456' \t",
            model_id="  gemini-3.5-flash-lite ",
        )
        assert provider.model_id == "gemini-3.5-flash-lite"
        mock_client_cls.assert_called_once_with(api_key="AIzaTrimmedKey456")

    assert DEFAULT_GEMINI_MODEL_ID == "gemini-3.5-flash-lite"


@pytest.mark.asyncio
async def test_gemini_uses_response_json_schema_not_openapi_response_schema() -> None:
    """Provider sends standard JSON Schema (`response_json_schema`) instead of `response_schema`."""
    ctx = _make_context()
    mock_client = MagicMock()
    mock_resp = MagicMock()
    mock_resp.text = (
        '{"questions": [{"suggested_kc_name": "KC", "question_text": "¿Qué mide el joule?", '
        '"question_type": "single_choice", "difficulty": 0.5, "bloom_taxonomy": "understand", '
        '"options": [{"text": "Energía", "is_correct": true, "misconception_explanation": null}, '
        '{"text": "Masa", "is_correct": false, "misconception_explanation": "Confunde magnitudes"}], '
        '"explanation": "El joule mide energía.", '
        '"source_references": [{"type": "page", "index": 1, "snippet": "El joule es la unidad de energia."}]}]}'
    )
    mock_resp.candidates = [MagicMock(finish_reason="STOP")]
    mock_resp.usage_metadata = None
    mock_client.aio.models.generate_content = AsyncMock(return_value=mock_resp)

    provider = GoogleGeminiQuestionGenerationProvider(client=mock_client, max_retries=0)
    await provider.generate_drafts("texto", None, ctx)

    call_kwargs = mock_client.aio.models.generate_content.call_args.kwargs
    sent_config = call_kwargs["config"]
    assert getattr(sent_config, "response_schema", None) is None
    json_schema = getattr(sent_config, "response_json_schema", None)
    assert isinstance(json_schema, dict)
    assert "properties" in json_schema
    assert "questions" in json_schema["properties"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("api_error_kwargs", "expected_exc", "expected_code", "expected_status"),
    [
        (
            {"code": 400, "response_json": {"error": {"message": "API key not valid. Please pass a valid API key.", "status": "INVALID_ARGUMENT"}}},
            ProviderAuthenticationError,
            "LLM_AUTH_ERROR",
            502,
        ),
        (
            {"code": 403, "response_json": {"error": {"message": "PERMISSION_DENIED", "status": "PERMISSION_DENIED"}}},
            ProviderAuthenticationError,
            "LLM_AUTH_ERROR",
            502,
        ),
        (
            {"code": 404, "response_json": {"error": {"message": "models/gemini-bad is not found", "status": "NOT_FOUND"}}},
            ProviderModelUnavailableError,
            "LLM_MODEL_UNAVAILABLE",
            502,
        ),
        (
            {"code": 429, "response_json": {"error": {"message": "Quota exceeded", "status": "RESOURCE_EXHAUSTED"}}},
            ProviderRateLimitError,
            "LLM_RATE_LIMITED",
            429,
        ),
    ],
)
async def test_gemini_error_classification_and_no_secret_leak(
    api_error_kwargs: dict,
    expected_exc: type[GenerationProviderError],
    expected_code: str,
    expected_status: int,
) -> None:
    """Gemini client errors map deterministically without retrying permanent failures or leaking keys."""
    ctx = _make_context()
    secret_sentinel = "AIzaSecretSentinelDoNotLeak999"

    with patch.dict(os.environ, {"GEMINI_API_KEY": secret_sentinel}):
        mock_client = MagicMock()
        mock_client.aio.models.generate_content = AsyncMock(
            side_effect=genai_errors.APIError(**api_error_kwargs)
        )
        provider = GoogleGeminiQuestionGenerationProvider(
            client=mock_client,
            api_key=secret_sentinel,
            max_retries=1,
            timeout_seconds=1.0,
        )

        with pytest.raises(expected_exc) as exc_info:
            await provider.generate_drafts("texto", None, ctx)

        err = exc_info.value
        assert err.code == expected_code
        assert err.status_code == expected_status
        assert secret_sentinel not in str(err.message_safe)
        assert secret_sentinel not in str(err.details)


@pytest.mark.asyncio
async def test_gemini_timeout_and_invalid_json_map_cleanly() -> None:
    """Timeouts and malformed responses raise LLM_TIMEOUT (504) and LLM_INVALID_RESPONSE (502)."""
    ctx = _make_context()

    # Timeout
    slow_client = MagicMock()
    slow_client.aio.models.generate_content = AsyncMock(side_effect=TimeoutError())
    p_slow = GoogleGeminiQuestionGenerationProvider(
        client=slow_client, max_retries=0, timeout_seconds=0.1
    )
    with pytest.raises(ProviderTimeoutError) as timeout_exc:
        await p_slow.generate_drafts("texto", None, ctx)
    assert timeout_exc.value.code == "LLM_TIMEOUT"
    assert timeout_exc.value.status_code == 504

    # Invalid JSON / empty response
    bad_client = MagicMock()
    bad_resp = MagicMock()
    bad_resp.text = "{not-valid-json"
    bad_resp.candidates = [MagicMock(finish_reason="STOP")]
    bad_client.aio.models.generate_content = AsyncMock(return_value=bad_resp)
    p_bad = GoogleGeminiQuestionGenerationProvider(client=bad_client, max_retries=0)
    with pytest.raises(ProviderResponseFormatError) as fmt_exc:
        await p_bad.generate_drafts("texto", None, ctx)
    assert fmt_exc.value.code == "LLM_INVALID_RESPONSE"
    assert fmt_exc.value.status_code == 502


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("raised_error", "expected_status", "expected_code"),
    [
        (ProviderAuthenticationError(), 502, "LLM_AUTH_ERROR"),
        (ProviderModelUnavailableError(), 502, "LLM_MODEL_UNAVAILABLE"),
        (ProviderRateLimitError(), 429, "LLM_RATE_LIMITED"),
        (ProviderTimeoutError(), 504, "LLM_TIMEOUT"),
        (ProviderResponseFormatError(), 502, "LLM_INVALID_RESPONSE"),
    ],
)
async def test_inline_from_text_endpoint_maps_llm_errors_to_rfc7807_without_secrets(
    raised_error: Exception,
    expected_status: int,
    expected_code: str,
) -> None:
    """POST /api/v1/content-generation/jobs/from-text returns stable RFC 7807 errors cleanly."""
    tenant_id = uuid.uuid4()
    teacher_id = uuid.uuid4()
    course_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    teacher_user = _make_teacher_user(teacher_id, tenant_id, course_id)
    secret_sentinel = "AIzaNeverInHttpPayload777"

    mock_provider = MagicMock()
    mock_provider.provider_name = "gemini"
    mock_provider.model_id = "gemini-3.5-flash-lite"
    mock_provider.generate_drafts = AsyncMock(side_effect=raised_error)
    mock_service = QuestionGenerationService(provider=mock_provider)

    mock_pool = _MockPool(_MockConn(tenant_id=tenant_id, kc_id=kc_id, course_id=course_id))

    app.dependency_overrides[get_current_user] = lambda: teacher_user
    app.dependency_overrides[get_database_pool] = lambda: mock_pool
    app.dependency_overrides[get_question_generation_service] = lambda: mock_service
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.post(
                "/api/v1/content-generation/jobs/from-text",
                json={
                    "knowledge_component_id": str(kc_id),
                    "course_id": str(course_id),
                    "source_text": (
                        "La energía mecánica total de un sistema conservativo permanece constante "
                        "cuando únicamente actúan fuerzas conservativas durante todo el trayecto analizado."
                    ),
                    "question_count": 2,
                },
            )
    finally:
        app.dependency_overrides.clear()

    assert res.status_code == expected_status
    body = res.json()
    assert body["code"] == expected_code
    assert body["status"] == expected_status
    assert isinstance(body["detail"], str) and len(body["detail"]) > 10
    assert secret_sentinel not in res.text


def test_lambda_sam_template_timeouts_and_default_model_coherent() -> None:
    """deploy/aws/template.yaml keeps Lambda timeout >= 60s, LLM budget < Lambda timeout, and valid default model."""
    template_text = (REPO_ROOT / "deploy/aws/template.yaml").read_text(encoding="utf-8")
    assert "Default: gemini-3.5-flash-lite" in template_text
    assert 'LLM_TIMEOUT_SECONDS: "25"' in template_text
    assert 'LLM_MAX_RETRIES: "1"' in template_text

    timeout_match = re.search(r"Timeout:\s+Type:\s+Number\s+Default:\s+(\d+)", template_text)
    assert timeout_match is not None
    lambda_timeout = int(timeout_match.group(1))
    assert lambda_timeout >= 60
    # Max 2 calls * 25s + 1.5s backoff = 51.5s < lambda_timeout
    assert 2 * 25 + 2 < lambda_timeout
