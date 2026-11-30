"""Factory for instantiating QuestionGenerationProvider based on dynamic configuration.

Adheres strictly to ADR-0004: reads LLM_PROVIDER and LLM_MODEL_ID from environment,
without hardcoding commercial vendors or model IDs in business logic.
"""

import os
from typing import Any

from app.content_generation.exceptions import (
    ContentGenerationError,
    InvalidProviderConfigurationError,
    UnsupportedProviderError,
)
from app.content_generation.providers.base import QuestionGenerationProvider
from app.content_generation.providers.mock_provider import (
    MockBehaviorMode,
    MockQuestionGenerationProvider,
)
from app.core.config import settings


def _is_truthy(val: str | bool | None) -> bool:
    if isinstance(val, bool):
        return val
    if not val:
        return False
    return str(val).strip().lower() in {"1", "true", "yes", "on"}


def get_llm_provider(
    provider_name: str | None = None,
    model_id: str | None = None,
    **kwargs: Any,
) -> QuestionGenerationProvider:
    """Instantiate and return a configured QuestionGenerationProvider.

    Args:
        provider_name: Explicit provider name. If None, resolved from env `LLM_PROVIDER` (default: 'mock').
        model_id: Explicit model identifier. If None, resolved from env `LLM_MODEL_ID` (default: 'mock-v1').
        **kwargs: Implementation-specific options (e.g. behavior_mode for mock).

    Returns:
        Instance conforming to QuestionGenerationProvider protocol.

    Raises:
        UnsupportedProviderError: If the requested provider is unknown or not supported in this milestone.
        ContentGenerationError: With status 503 (`CONTENT_GENERATION_UNAVAILABLE`) in production
            if real LLM provider/credentials are missing and mock fallback is not explicitly enabled.
    """
    env_provider = os.getenv("LLM_PROVIDER") or getattr(settings, "LLM_PROVIDER", "mock") or "mock"
    raw_env_model = os.getenv("LLM_MODEL_ID")
    resolved_provider = (provider_name or env_provider).strip().lower()
    if resolved_provider == "mock":
        env_model = raw_env_model if raw_env_model is not None else None
    else:
        env_model = raw_env_model or getattr(settings, "LLM_MODEL_ID", "") or None
    resolved_model_id = (model_id or env_model or "").strip() or None
    is_prod = (os.getenv("ENVIRONMENT") or settings.ENVIRONMENT).strip().lower() == "production"
    allow_mock_prod = _is_truthy(os.getenv("ALLOW_MOCK_LLM_IN_PRODUCTION")) or bool(
        getattr(settings, "ALLOW_MOCK_LLM_IN_PRODUCTION", False)
    )

    if resolved_provider == "mock":
        if is_prod and provider_name is None and not allow_mock_prod:
            raise ContentGenerationError(
                message_safe=(
                    "La generación automática con IA no está configurada para producción. "
                    "Configura LLM_PROVIDER ('gemini' u 'openai') y su clave de API correspondiente, "
                    "o crea preguntas manualmente en el banco del curso."
                ),
                code="CONTENT_GENERATION_UNAVAILABLE",
                status_code=503,
                details={"provider": "mock", "environment": "production"},
            )
        behavior_mode_val = kwargs.get("behavior_mode", MockBehaviorMode.VALID)
        if isinstance(behavior_mode_val, str):
            behavior_mode = MockBehaviorMode(behavior_mode_val)
        else:
            behavior_mode = behavior_mode_val

        custom_questions = kwargs.get("custom_questions", None)
        token_usage = kwargs.get("token_usage", None)
        simulated_latency_seconds = float(kwargs.get("simulated_latency_seconds", 0.0))

        return MockQuestionGenerationProvider(
            model_id=resolved_model_id or "mock-v1",
            behavior_mode=behavior_mode,
            custom_questions=custom_questions,
            token_usage=token_usage,
            simulated_latency_seconds=simulated_latency_seconds,
        )

    if resolved_provider in ("gemini", "google", "google_gemini"):
        from app.content_generation.providers.gemini_provider import (
            GoogleGeminiQuestionGenerationProvider,
        )

        try:
            return GoogleGeminiQuestionGenerationProvider(
                model_id=resolved_model_id,
                **kwargs,
            )
        except InvalidProviderConfigurationError as exc:
            if is_prod and not allow_mock_prod:
                raise ContentGenerationError(
                    message_safe=(
                        "El proveedor Gemini está seleccionado en producción pero falta la credencial GEMINI_API_KEY."
                    ),
                    code="CONTENT_GENERATION_UNAVAILABLE",
                    status_code=503,
                    details={"provider": "gemini"},
                ) from exc
            raise

    if resolved_provider == "openai":
        from app.content_generation.providers.openai_provider import (
            OpenAIQuestionGenerationProvider,
        )

        try:
            return OpenAIQuestionGenerationProvider(
                model_id=resolved_model_id,
                **kwargs,
            )
        except InvalidProviderConfigurationError as exc:
            if is_prod and not allow_mock_prod:
                raise ContentGenerationError(
                    message_safe=(
                        "El proveedor OpenAI está seleccionado en producción pero falta la credencial OPENAI_API_KEY."
                    ),
                    code="CONTENT_GENERATION_UNAVAILABLE",
                    status_code=503,
                    details={"provider": "openai"},
                ) from exc
            raise

    raise UnsupportedProviderError(
        f"El proveedor LLM '{resolved_provider}' no está implementado o no está configurado en este entorno.",
        details={"provider": resolved_provider, "model_id": resolved_model_id},
    )
