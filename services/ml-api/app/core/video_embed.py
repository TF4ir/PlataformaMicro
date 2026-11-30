"""Strict validation and canonicalization for embedded educational short videos and structured microcontent text."""

from __future__ import annotations

import re
from typing import Any, Literal
from urllib.parse import parse_qs, urlsplit

VideoProvider = Literal["youtube", "vimeo"]

_YOUTUBE_HOSTS = frozenset(
    {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "youtube-nocookie.com",
        "www.youtube-nocookie.com",
    }
)
_VIMEO_PUBLIC_HOSTS = frozenset({"vimeo.com", "www.vimeo.com"})
_YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_VIMEO_ID_RE = re.compile(r"^[0-9]{5,12}$")

MIN_VIDEO_DURATION_SECONDS = 1
MAX_VIDEO_DURATION_SECONDS = 600
MIN_STRUCTURED_TEXT_CHARS = 8


def parse_and_normalize_video_url(raw_url: str) -> tuple[str, VideoProvider]:
    """Validate an HTTPS short-video URL and canonicalize to privacy-safe embed URL.

    Accepted providers:
    - YouTube (`youtube.com`, `youtu.be`, `youtube-nocookie.com`) -> `https://www.youtube-nocookie.com/embed/{id}`
    - Vimeo (`vimeo.com`, `player.vimeo.com`) -> `https://player.vimeo.com/video/{id}`

    Rejects insecure schemes (`http:`, `javascript:`, `data:`), arbitrary domains,
    embedded credentials, custom ports, and malformed IDs with `ValueError`.
    """
    cleaned = raw_url.strip()
    if not cleaned:
        raise ValueError("La URL de video no puede estar vacía.")
    if any(ch.isspace() for ch in cleaned):
        raise ValueError("La URL de video no puede contener espacios o saltos de línea.")

    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() != "https":
        raise ValueError("Solo se permiten URLs de video con protocolo seguro https://.")
    if parsed.username or parsed.password or parsed.port is not None:
        raise ValueError("La URL de video no puede incluir credenciales ni puertos personalizados.")

    host = (parsed.hostname or "").lower()
    segments = [seg for seg in parsed.path.split("/") if seg]

    if host in _YOUTUBE_HOSTS:
        video_id = ""
        if parsed.path == "/watch":
            v_values = parse_qs(parsed.query).get("v", [])
            if len(v_values) == 1:
                video_id = v_values[0].strip()
        elif len(segments) == 2 and segments[0] in {"embed", "shorts"}:
            video_id = segments[1]

        if not _YOUTUBE_ID_RE.fullmatch(video_id):
            raise ValueError("El identificador del video de YouTube no es válido.")
        return f"https://www.youtube-nocookie.com/embed/{video_id}", "youtube"

    if host == "youtu.be":
        video_id = segments[0] if len(segments) == 1 else ""
        if not _YOUTUBE_ID_RE.fullmatch(video_id):
            raise ValueError("El enlace corto youtu.be no contiene un identificador de video válido.")
        return f"https://www.youtube-nocookie.com/embed/{video_id}", "youtube"

    if host in _VIMEO_PUBLIC_HOSTS:
        video_id = ""
        if len(segments) == 1:
            video_id = segments[0]
        elif len(segments) == 3 and segments[0] == "channels":
            video_id = segments[2]
        if not _VIMEO_ID_RE.fullmatch(video_id):
            raise ValueError("El identificador del video de Vimeo no es válido.")
        return f"https://player.vimeo.com/video/{video_id}", "vimeo"

    if host == "player.vimeo.com":
        video_id = segments[1] if len(segments) == 2 and segments[0] == "video" else ""
        if not _VIMEO_ID_RE.fullmatch(video_id):
            raise ValueError("La URL de reproductor Vimeo no contiene un identificador válido.")
        return f"https://player.vimeo.com/video/{video_id}", "vimeo"

    raise ValueError(
        "Proveedor de video no permitido. Usa una URL https:// válida de YouTube o Vimeo."
    )


def validate_video_duration_seconds(duration_seconds: Any) -> int | None:
    """Validate optional short-video duration within `[1, 600]` seconds."""
    if duration_seconds is None:
        return None
    if isinstance(duration_seconds, bool) or not isinstance(duration_seconds, int):
        raise ValueError(  # noqa: TRY004
            "La duración del video debe ser un número entero en segundos."
        )
    if duration_seconds < MIN_VIDEO_DURATION_SECONDS or duration_seconds > MAX_VIDEO_DURATION_SECONDS:
        raise ValueError(
            f"La duración del video corto debe estar entre {MIN_VIDEO_DURATION_SECONDS} y {MAX_VIDEO_DURATION_SECONDS} segundos."
        )
    return duration_seconds


def extract_video_embed_dict(content_body: dict[str, Any] | None) -> dict[str, Any] | None:
    """Safely extract and normalize an existing `video_embed` dictionary from `content_body`."""
    if not isinstance(content_body, dict):
        return None
    raw_embed = content_body.get("video_embed")
    if not isinstance(raw_embed, dict):
        return None
    raw_url = raw_embed.get("url")
    if not isinstance(raw_url, str) or not raw_url.strip():
        return None
    try:
        canonical_url, provider = parse_and_normalize_video_url(raw_url)
    except ValueError:
        return None
    result: dict[str, Any] = {"url": canonical_url, "provider": provider}
    raw_duration = raw_embed.get("duration_seconds")
    if isinstance(raw_duration, int) and not isinstance(raw_duration, bool) and 1 <= raw_duration <= MAX_VIDEO_DURATION_SECONDS:
        result["duration_seconds"] = raw_duration
    return result


def extract_structured_text_chars(content_body: dict[str, Any]) -> int:
    """Measure non-whitespace pedagogical text characters across summary and sections."""
    total_chars = 0
    for key in ("summary", "body", "content", "lead", "raw"):
        val = content_body.get(key)
        if isinstance(val, str):
            total_chars += len(val.strip())

    raw_sections = content_body.get("sections")
    if isinstance(raw_sections, list):
        for sec in raw_sections:
            if not isinstance(sec, dict):
                continue
            for key in ("heading", "title", "lead", "summary", "body", "content", "raw", "formula"):
                val = sec.get(key)
                if isinstance(val, str):
                    total_chars += len(val.strip())
            analogy = sec.get("analogy")
            if isinstance(analogy, dict):
                for akey in ("title", "text", "body"):
                    aval = analogy.get(akey)
                    if isinstance(aval, str):
                        total_chars += len(aval.strip())
            takeaways = sec.get("keyTakeaways") or sec.get("key_takeaways")
            if isinstance(takeaways, list):
                for item in takeaways:
                    if not isinstance(item, dict):
                        continue
                    for tkey in ("text", "body", "description"):
                        tval = item.get(tkey)
                        if isinstance(tval, str):
                            total_chars += len(tval.strip())
    return total_chars


def ensure_has_structured_text(content_body: dict[str, Any]) -> None:
    """Reject microcontents that lack structured pedagogical text (e.g. video-only)."""
    if not isinstance(content_body, dict) or extract_structured_text_chars(content_body) < MIN_STRUCTURED_TEXT_CHARS:
        raise ValueError(
            "El microcontenido debe incluir texto pedagógico estructurado (resumen o secciones de lectura), incluso si adjunta un video de apoyo."
        )


def normalize_content_body_with_video(
    content_body: dict[str, Any],
    *,
    video_url: str | None = None,
    video_duration_seconds: int | None = None,
) -> dict[str, Any]:
    """Validate structured text and optionally normalize/attach or clear `video_embed` inside `content_body`."""
    normalized = dict(content_body)
    ensure_has_structured_text(normalized)

    if video_url is not None:
        trimmed = video_url.strip()
        if not trimmed:
            normalized.pop("video_embed", None)
        else:
            canonical_url, provider = parse_and_normalize_video_url(trimmed)
            duration_clean = validate_video_duration_seconds(video_duration_seconds)
            embed: dict[str, Any] = {"url": canonical_url, "provider": provider}
            if duration_clean is not None:
                embed["duration_seconds"] = duration_clean
            normalized["video_embed"] = embed
        return normalized

    if "video_embed" in normalized:
        raw_embed = normalized["video_embed"]
        if raw_embed is None:
            normalized.pop("video_embed", None)
        else:
            if not isinstance(raw_embed, dict):
                raise ValueError("El bloque 'video_embed' debe ser un objeto válido.")
            raw_inner_url = raw_embed.get("url")
            if not isinstance(raw_inner_url, str) or not raw_inner_url.strip():
                normalized.pop("video_embed", None)
            else:
                canonical_url, provider = parse_and_normalize_video_url(raw_inner_url)
                inner_dur = raw_embed.get("duration_seconds", video_duration_seconds)
                duration_clean = validate_video_duration_seconds(inner_dur)
                embed = {"url": canonical_url, "provider": provider}
                if duration_clean is not None:
                    embed["duration_seconds"] = duration_clean
                normalized["video_embed"] = embed

    return normalized
