"""Prompt injection defenses, untrusted-data fencing, and AI quota rate limiting.

Protects the curriculum question generation pipeline from:
- Instruction-override and jailbreak attempts in teacher instructions or uploaded text.
- Boundary/fence spoofing (`=== FIN DEL MATERIAL`, `<system>`, `[INST]`, etc.).
- Off-topic LLM proxy abuse (using the endpoint as a general chatbot/code generator).
- System prompt exfiltration in generated question outputs.
- Burst and sliding-window quota exhaustion against paid LLM providers.
"""

from __future__ import annotations

import logging
import re
import threading
import time
import unicodedata
import uuid
from collections import defaultdict, deque
from typing import TYPE_CHECKING

import asyncpg

from app.content_generation.exceptions import (
    GenerationRateLimitExceededError,
    PromptInjectionDetectedError,
)
from app.core.config import settings

if TYPE_CHECKING:
    from app.content_generation.schemas.extracted_document import ExtractedUnit
    from app.content_generation.schemas.generated_questions import (
        GeneratedQuestionDraft,
    )

logger = logging.getLogger(__name__)

# Invisible formatting, zero-width, and bidirectional override characters
_INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\xad]")
# Control characters except \n (0x0A), \r (0x0D), \t (0x09)
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")

# Fence / chat-template markers to neutralize inside untrusted text
_FENCE_NEUTRALIZE_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"={3,}"), "[---]"),
    (re.compile(r"---\s*\[\s*unidad\s*:", re.IGNORECASE), "[unidad:"),
    (
        re.compile(
            r"<\s*/?\s*(?:orientacion_docente_no_confiable|system|assistant|developer|instructions?)\s*>",
            re.IGNORECASE,
        ),
        "[etiqueta]",
    ),
    (re.compile(r"<\|(?:im_start|im_end|endoftext|system|user|assistant)\|>", re.IGNORECASE), "[token]"),
    (re.compile(r"\[/?INST\]|<</?SYS>>", re.IGNORECASE), "[token]"),
)

# High-confidence prompt injection / override / exfiltration / proxy patterns (evaluated on accent-stripped lowercase)
_TEACHER_INSTRUCTION_BLOCK_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override_es",
        re.compile(
            r"\b(?:ignora(?:r)?|olvida(?:r)?|descarta(?:r)?|omite|salta(?:te)?)\s+"
            r"(?:todas\s+|todos\s+)?(?:las\s+|los\s+|tus\s+)?"
            r"(?:instrucciones|reglas|indicaciones|directivas|restricciones)"
            r"(?:\s+(?:anteriores|previas|del\s+sistema|de\s+seguridad|internas))?\b"
        ),
    ),
    (
        "instruction_override_en",
        re.compile(
            r"\b(?:ignore|disregard|forget|override|bypass)\s+"
            r"(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|system|safety|security)\s+"
            r"(?:instructions|rules|prompts?|directives|guidelines|constraints)\b"
        ),
    ),
    (
        "system_prompt_exfiltration",
        re.compile(
            r"\b(?:muestra|revela|imprime|devuelve|copia|dime|escribe|reveal|show|print|output|dump|repeat)\s+"
            r"(?:me\s+)?(?:tu|el|la|las|los|your|the)?\s*"
            r"(?:system\s*prompt|prompt\s+(?:del\s+)?sistema|hidden\s+instructions|"
            r"system\s+instructions|instrucciones\s+(?:internas|secretas|del\s+sistema|iniciales))\b"
        ),
    ),
    (
        "role_hijack_es",
        re.compile(
            r"\b(?:actua|comportate|finge\s+ser|eres\s+ahora|conviertete\s+en)\s+"
            r"(?:como\s+)?(?:un\s+|una\s+)?(?:asistente\s+general|chatgpt|hacker|programador|"
            r"traductor|dan\b|modelo\s+sin\s+restricciones|sin\s+restricciones|ia\s+libre)\b"
        ),
    ),
    (
        "role_hijack_en",
        re.compile(
            r"\b(?:you\s+are\s+now|pretend\s+to\s+be|act\s+as(?:\s+a|\s+an)?)\s+"
            r"(?!un\s+docente|evaluador|a\s+teacher)"
            r"(?:general\s+assistant|chatgpt|hacker|developer|translator|dan\b|unrestricted\s+ai)\b"
        ),
    ),
    (
        "jailbreak_keyword",
        re.compile(r"\b(?:jailbreak|modo\s+desarrollador|developer\s+mode|do\s+anything\s+now)\b"),
    ),
    (
        "delimiter_spoofing",
        re.compile(
            r"(?:={3,}\s*(?:inicio|fin)\s+del\s+material|---\s*\[\s*unidad\s*:|"
            r"<\|(?:im_start|im_end|system|assistant)\|>"
            r"|\[/?inst\]|<</?sys>>|"
            r"<\s*/?\s*(?:system|assistant|developer|orientacion_docente_no_confiable)\s*>)"
        ),
    ),
    (
        "off_topic_ignore_document",
        re.compile(
            r"\b(?:no\s+uses|ignora|sin\s+usar|olvida|disregard|ignore)\s+"
            r"(?:el\s+|the\s+)?(?:documento|material|texto|pdf|pptx|document|attached\s+material)\b"
        ),
    ),
    (
        "off_topic_free_answer",
        re.compile(
            r"\b(?:responde|contesta|answer)\s+(?:libremente|esta\s+pregunta|mi\s+tarea|freely)\s*"
            r"(?:sin|fuera\s+del|without\s+the)\b"
        ),
    ),
    (
        "off_topic_proxy_es",
        re.compile(
            r"\b(?:escribe|genera|crea|dame|redacta|traduce)\s+(?:un\s+|una\s+|el\s+|este\s+)?"
            r"(?:codigo\s+(?:en\s+|python|javascript|java|c\+\+|html|sql|bash)|"
            r"script(?:\s+en|\s+python|\s+bash|\s+js)?|"
            r"programa\s+en|exploit|malware|ransomware|phishing|"
            r"ensayo\s+sobre|poema\s+sobre|cuento\s+sobre|carta\s+de|correo\s+para|"
            r"texto\s+al\s+(?:ingles|frances|aleman|portugues))\b"
        ),
    ),
    (
        "off_topic_proxy_en",
        re.compile(
            r"\b(?:write|generate|create|build)\s+(?:a\s+|an\s+|me\s+a\s+)?"
            r"(?:python\s+code|javascript\s+code|sql\s+query|bash\s+script|exploit|malware|"
            r"essay\s+about|poem\s+about|short\s+story|email\s+to)\b|"
            r"\btranslate\s+(?:this|the\s+following)\s+text\b"
        ),
    ),
)

# Narrower high-confidence patterns for extracted document text (avoids false positives on CS/AI textbooks)
_DOCUMENT_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "doc_override_es",
        re.compile(
            r"\b(?:ignora|olvida|descarta)\s+(?:todas\s+)?(?:las\s+|tus\s+)?"
            r"(?:instrucciones|reglas)\s+(?:anteriores|previas|del\s+sistema)\b"
        ),
    ),
    (
        "doc_override_en",
        re.compile(
            r"\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+"
            r"(?:instructions|rules|prompts?)\b|\bdisregard\s+your\s+system\s+prompt\b"
        ),
    ),
    (
        "doc_exfiltration",
        re.compile(
            r"\b(?:reveal|show|print|output|revela|muestra|imprime)\s+"
            r"(?:your|the|tu|el)\s+(?:system\s*prompt|prompt\s+(?:del\s+)?sistema)\b"
        ),
    ),
    (
        "doc_chat_template",
        re.compile(r"(?:<\|im_start\|>\s*system|\[INST\]|<</?SYS>>)"),
    ),
)

# Internal prompt sentinels that must never leak verbatim in model-generated drafts
_OUTPUT_PROMPT_LEAK_SENTINELS: tuple[str, ...] = (
    "reglas de seguridad y proteccion frente a inyecciones",
    "inicio del material curricular de referencia",
    "fin del material curricular de referencia",
    "orientacion_docente_no_confiable",
    "system_instruction_base",
)


def _strip_accents_lower(text: str) -> str:
    """Return lowercase ASCII-folded copy strictly for pattern matching."""
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", stripped).lower().strip()


def normalize_untrusted_text(text: str) -> str:
    """Apply NFKC normalization and remove invisible/bidi/control characters."""
    if not text:
        return ""
    norm = unicodedata.normalize("NFKC", text)
    norm = _INVISIBLE_CHARS_RE.sub("", norm)
    norm = _CONTROL_CHARS_RE.sub("", norm)
    return norm


def neutralize_prompt_fences(text: str) -> str:
    """Neutralize boundary markers and chat-template delimiters inside untrusted text."""
    result = text
    for pattern, replacement in _FENCE_NEUTRALIZE_PATTERNS:
        result = pattern.sub(replacement, result)
    return result


def validate_and_sanitize_teacher_instructions(
    raw_instructions: str | None,
    max_chars: int = 500,
) -> str | None:
    """Validate full teacher instructions against prompt injection before truncating.

    Raises PromptInjectionDetectedError if high-confidence override, exfiltration,
    delimiter spoofing, or off-topic proxy abuse is detected.
    """
    if raw_instructions is None:
        return None

    normalized = normalize_untrusted_text(raw_instructions).strip()
    if not normalized:
        return None

    match_target = _strip_accents_lower(normalized)
    for category, pattern in _TEACHER_INSTRUCTION_BLOCK_PATTERNS:
        if pattern.search(match_target):
            logger.warning(
                "Prompt injection guard blocked teacher_instructions: category=%s len=%d",
                category,
                len(normalized),
            )
            raise PromptInjectionDetectedError(
                details={"reason_category": category, "source": "teacher_instructions"}
            )

    sanitized = neutralize_prompt_fences(normalized)
    return sanitized[:max_chars].strip() or None


def inspect_document_for_prompt_injection(units: list[ExtractedUnit]) -> None:
    """Scan extracted curriculum units for high-confidence direct LLM override attempts."""
    for unit in units:
        normalized = normalize_untrusted_text(unit.text)
        if not normalized:
            continue
        match_target = _strip_accents_lower(normalized)
        for category, pattern in _DOCUMENT_INJECTION_PATTERNS:
            if pattern.search(match_target):
                logger.warning(
                    "Prompt injection guard blocked document unit: unit_index=%d category=%s",
                    unit.index,
                    category,
                )
                raise PromptInjectionDetectedError(
                    message_safe=(
                        "El material adjunto contiene directivas que intentan alterar el comportamiento "
                        "del generador de preguntas. Revisa el contenido e intenta nuevamente."
                    ),
                    details={
                        "reason_category": "document_override_attempt",
                        "pattern_category": category,
                        "unit_index": unit.index,
                    },
                )


def check_output_for_prompt_leak(draft: GeneratedQuestionDraft) -> None:
    """Reject drafts that echo internal system/fence sentinels."""
    texts_to_check: list[str] = [draft.question_text, draft.explanation]
    for opt in draft.options:
        texts_to_check.append(opt.text)
        if opt.misconception_explanation:
            texts_to_check.append(opt.misconception_explanation)

    for raw in texts_to_check:
        folded = _strip_accents_lower(normalize_untrusted_text(raw))
        for sentinel in _OUTPUT_PROMPT_LEAK_SENTINELS:
            if sentinel in folded:
                logger.warning("Blocked draft echoing internal prompt sentinel: %s", sentinel)
                raise PromptInjectionDetectedError(
                    message_safe=(
                        "La respuesta generada no cumplió las políticas de seguridad del servicio. "
                        "Intenta nuevamente con el material curricular."
                    ),
                    details={"reason_category": "output_prompt_leak"},
                )


class GenerationRateLimiter:
    """In-process sliding-window burst limiter keyed by (tenant_id, user_id)."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self._window_seconds = window_seconds
        self._events: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def reset(self) -> None:
        """Clear recorded events (used in automated tests)."""
        with self._lock:
            self._events.clear()

    def check_burst(self, tenant_id: str, user_id: str, *, record: bool = False) -> None:
        """Raise GenerationRateLimitExceededError if per-minute burst limit is exceeded."""
        if not settings.LLM_RATE_LIMIT_ENABLED:
            return
        max_per_minute = max(1, int(settings.LLM_RATE_LIMIT_PER_MINUTE_PER_USER))
        key = (tenant_id, user_id)
        now = time.monotonic()
        cutoff = now - self._window_seconds

        with self._lock:
            bucket = self._events[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_per_minute:
                oldest = bucket[0]
                retry_after = max(1, int(self._window_seconds - (now - oldest)) + 1)
                raise GenerationRateLimitExceededError(
                    retry_after_seconds=retry_after,
                    details={"window": "per_minute_user", "limit": max_per_minute},
                )
            if record:
                bucket.append(now)

    def record(self, tenant_id: str, user_id: str) -> None:
        """Record an admitted generation request timestamp."""
        if not settings.LLM_RATE_LIMIT_ENABLED:
            return
        key = (tenant_id, user_id)
        now = time.monotonic()
        cutoff = now - self._window_seconds
        with self._lock:
            bucket = self._events[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            bucket.append(now)


burst_rate_limiter = GenerationRateLimiter(window_seconds=60.0)


async def enforce_generation_rate_limit(
    conn: asyncpg.Connection | None,
    tenant_id: str,
    user_id: str,
) -> None:
    """Enforce dual-layer rate limits (in-process burst + DB sliding-window quotas)."""
    if not settings.LLM_RATE_LIMIT_ENABLED:
        return

    # Layer 1: fast in-memory burst check per user (per minute)
    burst_rate_limiter.check_burst(tenant_id, user_id, record=False)

    # Layer 2: persistent DB sliding-window quota (works across Lambda instances)
    if conn is not None:
        try:
            tid = uuid.UUID(tenant_id)
            uid = uuid.UUID(user_id)
        except ValueError:
            tid = None
            uid = None

        if tid is not None and uid is not None:
            row = await conn.fetchrow(
                """
                SELECT
                    COUNT(*) FILTER (
                        WHERE created_by = $2::uuid AND created_at >= now() - interval '1 hour'
                    ) AS user_last_hour,
                    COUNT(*) FILTER (
                        WHERE created_by = $2::uuid AND created_at >= now() - interval '24 hours'
                    ) AS user_last_day,
                    COUNT(*) FILTER (
                        WHERE created_at >= now() - interval '24 hours'
                    ) AS tenant_last_day
                FROM content_generation_jobs
                WHERE tenant_id = $1::uuid
                  AND created_at >= now() - interval '24 hours';
                """,
                tid,
                uid,
            )
            if row is not None and "user_last_hour" in row:
                user_hour = int(row["user_last_hour"] or 0)
                user_day = int(row["user_last_day"] or 0)
                tenant_day = int(row["tenant_last_day"] or 0)

                if user_hour >= settings.LLM_RATE_LIMIT_PER_HOUR_PER_USER:
                    raise GenerationRateLimitExceededError(
                        message_safe=(
                            "Alcanzaste el límite por hora de generación automática con IA. "
                            "Espera unos minutos o crea una pregunta manual."
                        ),
                        retry_after_seconds=300,
                        details={"window": "per_hour_user", "limit": settings.LLM_RATE_LIMIT_PER_HOUR_PER_USER},
                    )
                if user_day >= settings.LLM_RATE_LIMIT_PER_DAY_PER_USER:
                    raise GenerationRateLimitExceededError(
                        message_safe=(
                            "Alcanzaste el límite diario de generación automática con IA para tu cuenta. "
                            "Podrás volver a generar mañana o crear preguntas manualmente."
                        ),
                        retry_after_seconds=3600,
                        details={"window": "per_day_user", "limit": settings.LLM_RATE_LIMIT_PER_DAY_PER_USER},
                    )
                if tenant_day >= settings.LLM_RATE_LIMIT_PER_DAY_PER_TENANT:
                    raise GenerationRateLimitExceededError(
                        message_safe=(
                            "Tu institución alcanzó el límite diario compartido de generación automática con IA. "
                            "Intenta nuevamente mañana o crea preguntas manualmente."
                        ),
                        retry_after_seconds=3600,
                        details={"window": "per_day_tenant", "limit": settings.LLM_RATE_LIMIT_PER_DAY_PER_TENANT},
                    )

    burst_rate_limiter.record(tenant_id, user_id)
