/**
 * Pure R4.2 helpers for short-video embed URL sanitization (YouTube nocookie / Vimeo)
 * and structured microcontent authoring validation.
 *
 * Intentionally free of React/Next imports so it can be unit-tested directly
 * with `node --test`.
 */

import type {
  MicrocontentDetailResponse,
  VideoEmbedMetadata,
} from "./api/contracts";
import type { MicrocontentSectionItem } from "./api/microcontents";

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const VIMEO_PUBLIC_HOSTS = new Set(["vimeo.com", "www.vimeo.com"]);

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID_RE = /^[0-9]{5,12}$/;

export const MIN_VIDEO_DURATION_SECONDS = 1;
export const MAX_VIDEO_DURATION_SECONDS = 600;
export const MIN_STRUCTURED_TEXT_CHARS = 8;

export type VideoUrlValidationResult =
  | {
      ok: true;
      embed: VideoEmbedMetadata | null;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Parses and canonicalizes an optional external short-video URL into a safe,
 * privacy-enhanced embed URL (`youtube-nocookie.com` or `player.vimeo.com`).
 *
 * Rejects insecure schemes (`http:`, `javascript:`, `data:`), arbitrary domains,
 * credentials, custom ports, and malformed IDs.
 */
export function parseVideoEmbedUrl(
  rawUrl: string | null | undefined,
  durationSeconds?: number | null
): VideoUrlValidationResult {
  if (rawUrl == null || rawUrl.trim() === "") {
    return { ok: true, embed: null };
  }

  const cleaned = rawUrl.trim();
  if (/\s/.test(cleaned)) {
    return {
      ok: false,
      error: "La URL del video no puede contener espacios ni saltos de línea.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return {
      ok: false,
      error: "Ingresa una URL válida que comience con https://.",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "Solo se permiten enlaces seguros con protocolo https://.",
    };
  }

  if (parsed.username || parsed.password || parsed.port !== "") {
    return {
      ok: false,
      error: "La URL no puede incluir credenciales ni puertos personalizados.",
    };
  }

  let normalizedDuration: number | undefined;
  if (durationSeconds != null) {
    if (
      typeof durationSeconds !== "number" ||
      !Number.isInteger(durationSeconds) ||
      durationSeconds < MIN_VIDEO_DURATION_SECONDS ||
      durationSeconds > MAX_VIDEO_DURATION_SECONDS
    ) {
      return {
        ok: false,
        error: `La duración del video corto debe estar entre ${MIN_VIDEO_DURATION_SECONDS} y ${MAX_VIDEO_DURATION_SECONDS} segundos (máximo 10 min).`,
      };
    }
    normalizedDuration = durationSeconds;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (YOUTUBE_HOSTS.has(host)) {
    let videoId = "";
    if (parsed.pathname === "/watch") {
      const candidates = parsed.searchParams.getAll("v");
      if (candidates.length === 1) {
        videoId = candidates[0].trim();
      }
    } else if (
      segments.length === 2 &&
      (segments[0] === "embed" || segments[0] === "shorts")
    ) {
      videoId = segments[1];
    }

    if (!YOUTUBE_ID_RE.test(videoId)) {
      return {
        ok: false,
        error: "El enlace de YouTube no contiene un identificador de video válido.",
      };
    }

    return {
      ok: true,
      embed: {
        url: `https://www.youtube-nocookie.com/embed/${videoId}`,
        provider: "youtube",
        ...(normalizedDuration !== undefined
          ? { duration_seconds: normalizedDuration }
          : {}),
      },
    };
  }

  if (host === "youtu.be") {
    const videoId = segments.length === 1 ? segments[0] : "";
    if (!YOUTUBE_ID_RE.test(videoId)) {
      return {
        ok: false,
        error: "El enlace corto youtu.be no contiene un identificador válido.",
      };
    }

    return {
      ok: true,
      embed: {
        url: `https://www.youtube-nocookie.com/embed/${videoId}`,
        provider: "youtube",
        ...(normalizedDuration !== undefined
          ? { duration_seconds: normalizedDuration }
          : {}),
      },
    };
  }

  if (VIMEO_PUBLIC_HOSTS.has(host)) {
    let videoId = "";
    if (segments.length === 1) {
      videoId = segments[0];
    } else if (segments.length === 3 && segments[0] === "channels") {
      videoId = segments[2];
    }

    if (!VIMEO_ID_RE.test(videoId)) {
      return {
        ok: false,
        error: "El enlace de Vimeo no contiene un identificador numérico válido.",
      };
    }

    return {
      ok: true,
      embed: {
        url: `https://player.vimeo.com/video/${videoId}`,
        provider: "vimeo",
        ...(normalizedDuration !== undefined
          ? { duration_seconds: normalizedDuration }
          : {}),
      },
    };
  }

  if (host === "player.vimeo.com") {
    const videoId =
      segments.length === 2 && segments[0] === "video" ? segments[1] : "";
    if (!VIMEO_ID_RE.test(videoId)) {
      return {
        ok: false,
        error: "La URL de reproductor Vimeo no contiene un identificador válido.",
      };
    }

    return {
      ok: true,
      embed: {
        url: `https://player.vimeo.com/video/${videoId}`,
        provider: "vimeo",
        ...(normalizedDuration !== undefined
          ? { duration_seconds: normalizedDuration }
          : {}),
      },
    };
  }

  return {
    ok: false,
    error:
      "Proveedor no permitido. Ingresa un enlace https:// válido de YouTube o Vimeo.",
  };
}

/**
 * Safely resolves validated video embed metadata from a microcontent detail
 * or editor `content_body`, re-checking the canonical embed URL before rendering an iframe.
 */
export function resolveMicrocontentVideoEmbed(
  source:
    | Pick<MicrocontentDetailResponse, "video_embed" | "content_body">
    | { video_embed?: unknown; content_body?: Record<string, unknown> | null }
    | null
    | undefined
): VideoEmbedMetadata | null {
  if (!source || typeof source !== "object") {
    return null;
  }

  const candidate =
    source.video_embed ??
    (source.content_body && typeof source.content_body === "object"
      ? (source.content_body as Record<string, unknown>).video_embed
      : null);

  if (!candidate || typeof candidate !== "object") {
    return null;
  }

  const record = candidate as Record<string, unknown>;
  const rawUrl = typeof record.url === "string" ? record.url : "";
  const rawDuration =
    typeof record.duration_seconds === "number" ? record.duration_seconds : null;

  const parsed = parseVideoEmbedUrl(rawUrl, rawDuration);
  return parsed.ok ? parsed.embed : null;
}

export interface AuthoringSectionDraft {
  navTitle: string;
  heading: string;
  tag: string;
  lead: string;
  body: string;
  durationMinutes: number;
  formula?: string;
}

export interface MicrocontentAuthoringDraft {
  knowledgeComponentId: string;
  title: string;
  contentType: "text_summary" | "infographic_card" | "concept_map";
  estimatedDurationMinutes: number;
  summary: string;
  sections: AuthoringSectionDraft[];
  videoUrl?: string;
  videoDurationSeconds?: number | null;
}

export function countAuthoringTextChars(draft: MicrocontentAuthoringDraft): number {
  let total = draft.summary.trim().length;
  for (const sec of draft.sections) {
    total +=
      sec.heading.trim().length +
      sec.lead.trim().length +
      sec.body.trim().length +
      (sec.formula?.trim().length ?? 0);
  }
  return total;
}

export function validateMicrocontentAuthoringDraft(
  draft: MicrocontentAuthoringDraft
): { ok: true; videoEmbed: VideoEmbedMetadata | null } | { ok: false; error: string } {
  if (!draft.knowledgeComponentId.trim()) {
    return {
      ok: false,
      error: "Selecciona un componente de conocimiento (KC) para asociar esta lección.",
    };
  }
  if (draft.title.trim().length < 3) {
    return {
      ok: false,
      error: "El título debe tener al menos 3 caracteres.",
    };
  }
  if (
    !Number.isFinite(draft.estimatedDurationMinutes) ||
    draft.estimatedDurationMinutes < 1 ||
    draft.estimatedDurationMinutes > 30
  ) {
    return {
      ok: false,
      error: "La duración estimada debe estar entre 1 y 30 minutos.",
    };
  }
  if (draft.sections.length === 0) {
    return {
      ok: false,
      error: "Agrega al menos una sección de lectura estructurada.",
    };
  }

  const hasValidSection = draft.sections.some(
    (s) => s.heading.trim().length >= 2 && (s.body.trim().length >= 5 || s.lead.trim().length >= 5)
  );
  if (!hasValidSection || countAuthoringTextChars(draft) < MIN_STRUCTURED_TEXT_CHARS) {
    return {
      ok: false,
      error:
        "Todo microcontenido requiere texto pedagógico estructurado (resumen o desarrollo en secciones), incluso cuando incluye video.",
    };
  }

  const videoCheck = parseVideoEmbedUrl(draft.videoUrl, draft.videoDurationSeconds);
  if (!videoCheck.ok) {
    return { ok: false, error: videoCheck.error };
  }

  return { ok: true, videoEmbed: videoCheck.embed };
}

export function buildStructuredContentBody(
  draft: MicrocontentAuthoringDraft
): Record<string, unknown> {
  const sections: MicrocontentSectionItem[] = draft.sections.map((sec, idx) => ({
    id: idx + 1,
    navTitle: sec.navTitle.trim() || sec.heading.trim() || `Paso ${idx + 1}`,
    heading: sec.heading.trim() || draft.title.trim(),
    tag: sec.tag.trim() || "Microlección",
    lead: sec.lead.trim(),
    durationMinutes:
      Number.isFinite(sec.durationMinutes) && sec.durationMinutes > 0
        ? Math.round(sec.durationMinutes)
        : 1,
    ...(sec.body.trim() ? { body: sec.body.trim() } : {}),
    ...(sec.formula?.trim() ? { formula: sec.formula.trim() } : {}),
  }));

  const videoResult = parseVideoEmbedUrl(draft.videoUrl, draft.videoDurationSeconds);
  const contentBody: Record<string, unknown> = {
    summary: draft.summary.trim() || sections[0]?.lead || draft.title.trim(),
    sections,
  };
  if (videoResult.ok && videoResult.embed) {
    contentBody.video_embed = videoResult.embed;
  }
  return contentBody;
}
