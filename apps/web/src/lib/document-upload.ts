export const MAX_INLINE_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MIN_SOURCE_TEXT_USEFUL_CHARS = 120;
export const MAX_SOURCE_TEXT_CHARS = 24_000;
export const MAX_EFFECTIVE_INSTRUCTIONS_CHARS = 500;

export type BloomTargetOption =
  | "mixed"
  | "remember"
  | "understand"
  | "apply"
  | "analyze"
  | "evaluate";

export type QuestionFormatOption = "single_choice" | "true_false" | "mixed";

export type PedagogicalFocusId =
  | "practical_cases"
  | "common_misconceptions"
  | "data_interpretation"
  | "key_concepts"
  | "detailed_feedback";

export interface TeacherGenerationPreferences {
  bloomLevel: BloomTargetOption;
  questionFormat: QuestionFormatOption;
  optionCount: 3 | 4 | 5;
  focusAreas: PedagogicalFocusId[];
  scopeHint: string;
  customInstructions: string;
}

const BLOOM_INSTRUCTION_LABELS: Record<Exclude<BloomTargetOption, "mixed">, string> = {
  remember: "Nivel Bloom: recordar conceptos clave",
  understand: "Nivel Bloom: comprender y explicar",
  apply: "Nivel Bloom: aplicar en situaciones",
  analyze: "Nivel Bloom: analizar relaciones y causas",
  evaluate: "Nivel Bloom: evaluar y argumentar",
};

const FOCUS_INSTRUCTION_LABELS: Record<PedagogicalFocusId, string> = {
  practical_cases: "Enfoque: casos prácticos cotidianos",
  common_misconceptions: "Distractores basados en errores conceptuales frecuentes",
  data_interpretation: "Priorizar interpretación de datos, tablas o esquemas",
  key_concepts: "Priorizar definiciones y fundamentos esenciales",
  detailed_feedback: "Explicación formativa detallada",
};

/**
 * Compose teacher pedagogical preferences into a concise, backend-compatible
 * instructions string capped at MAX_EFFECTIVE_INSTRUCTIONS_CHARS (500 chars,
 * matching the LLM prompt limit in services/ml-api).
 */
export function composeTeacherGenerationInstructions(
  prefs: TeacherGenerationPreferences,
): string | undefined {
  const parts: string[] = [];

  if (prefs.bloomLevel !== "mixed") {
    parts.push(BLOOM_INSTRUCTION_LABELS[prefs.bloomLevel]);
  }

  if (prefs.questionFormat === "true_false") {
    parts.push("Formato: verdadero/falso (2 opciones)");
  } else if (prefs.questionFormat === "mixed") {
    parts.push("Formato: combinar opción múltiple y verdadero/falso");
    if (prefs.optionCount !== 4) {
      parts.push(`${prefs.optionCount} alternativas en opción múltiple`);
    }
  } else if (prefs.optionCount !== 4) {
    parts.push(`Formato: opción múltiple con ${prefs.optionCount} alternativas`);
  }

  for (const focusId of prefs.focusAreas) {
    const label = FOCUS_INSTRUCTION_LABELS[focusId];
    if (label) parts.push(label);
  }

  const trimmedScope = prefs.scopeHint.trim();
  if (trimmedScope) {
    parts.push(`Priorizar sección/páginas: ${trimmedScope}`);
  }

  const trimmedCustom = prefs.customInstructions.trim();
  if (trimmedCustom) {
    parts.push(trimmedCustom);
  }

  if (parts.length === 0) return undefined;

  const joined = parts.join(". ");
  if (joined.length <= MAX_EFFECTIVE_INSTRUCTIONS_CHARS) {
    return joined;
  }
  return joined.slice(0, MAX_EFFECTIVE_INSTRUCTIONS_CHARS).trimEnd();
}

export interface DocumentValidationResult {
  valid: boolean;
  extension: ".pdf" | ".pptx" | null;
  error?: string;
}

/**
 * Pure client-side validation for PDF/PPTX uploads before sending multipart form data
 * to the serverless FastAPI endpoint. Matches backend 10 MB and extension limits.
 */
export function validateInlineDocumentFile(file: {
  name: string;
  size: number;
  type?: string;
}): DocumentValidationResult {
  const normalizedName = file.name.trim().toLowerCase();
  const ext = normalizedName.endsWith(".pdf")
    ? ".pdf"
    : normalizedName.endsWith(".pptx")
      ? ".pptx"
      : null;

  if (!ext) {
    return {
      valid: false,
      extension: null,
      error: "Solo se admiten archivos .pdf o .pptx. Los formatos .doc/.docx o imágenes no están soportados.",
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      extension: ext,
      error: "El archivo seleccionado está vacío (0 bytes).",
    };
  }

  if (file.size > MAX_INLINE_DOCUMENT_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      extension: ext,
      error: `El archivo pesa ${sizeMb} MB y supera el máximo permitido de 10 MB.`,
    };
  }

  return { valid: true, extension: ext };
}

export function validateSourceTextInput(text: string): {
  valid: boolean;
  usefulChars: number;
  error?: string;
} {
  const trimmed = text.trim();
  const usefulChars = trimmed.replace(/\s+/g, "").length;
  if (usefulChars < MIN_SOURCE_TEXT_USEFUL_CHARS) {
    return {
      valid: false,
      usefulChars,
      error: `Ingresa al menos ${MIN_SOURCE_TEXT_USEFUL_CHARS} caracteres útiles (${usefulChars} actuales) para generar preguntas con sustento.`,
    };
  }
  if (trimmed.length > MAX_SOURCE_TEXT_CHARS) {
    return {
      valid: false,
      usefulChars,
      error: `El texto supera el límite de ${MAX_SOURCE_TEXT_CHARS.toLocaleString("es-PE")} caracteres.`,
    };
  }
  return { valid: true, usefulChars };
}

/**
 * Translate HTTP/RFC-7807 error payloads from inline generation endpoints into
 * clear, actionable guidance for teachers (distinguishing scanned PDFs, oversized files, etc.).
 */
export function formatInlineGenerationError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "");
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status ?? 0)
      : 0;

  if (code === "EMPTY_OR_SCANNED_DOCUMENT") {
    return (
      "No encontramos texto seleccionable suficiente en tu archivo. " +
      "Si tu PDF es escaneado o solo contiene imágenes, copia el texto en la pestaña 'Pegar texto curricular' o usa la opción de crear pregunta manual."
    );
  }
  if (code === "FILE_TOO_LARGE" || status === 413) {
    return "El archivo excede los 10 MB permitidos. Divide el material o pega el fragmento clave en 'Pegar texto curricular'.";
  }
  if (code === "ENCRYPTED_DOCUMENT") {
    return "El PDF tiene contraseña o protección activa. Desbloquéalo antes de subirlo.";
  }
  if (
    code === "ZIP_BOMB_DETECTED" ||
    code === "CORRUPT_DOCUMENT" ||
    code === "INVALID_FILE_SIGNATURE" ||
    code === "UNSUPPORTED_FILE_EXTENSION"
  ) {
    return message || "El archivo no es un PDF/PPTX válido o no pudo leerse de forma segura.";
  }
  if (code === "LLM_AUTH_ERROR" || code === "PROVIDER_AUTHENTICATION_ERROR") {
    return "La credencial del proveedor IA no es válida o no tiene permisos activos. Contacta al administrador o usa 'Crear pregunta manual'.";
  }
  if (code === "LLM_MODEL_UNAVAILABLE") {
    return "El modelo IA configurado no está disponible actualmente. Verifica la configuración del servicio o usa 'Crear pregunta manual'.";
  }
  if (code === "PROMPT_INJECTION_DETECTED") {
    return (
      "Las instrucciones o el texto contienen directivas no permitidas ajenas a la generación curricular. " +
      "Redacta únicamente criterios pedagógicos (tema, nivel cognitivo, formato o enfoque)."
    );
  }
  if (code === "GENERATION_RATE_LIMITED") {
    return (
      message ||
      "Alcanzaste temporalmente el límite de solicitudes de generación con IA. Espera unos minutos o crea una pregunta manual."
    );
  }
  if (
    code === "LLM_RATE_LIMITED" ||
    code === "PROVIDER_RATE_LIMIT_EXCEEDED" ||
    status === 429
  ) {
    return "Se alcanzó temporalmente el límite de solicitudes del proveedor IA. Intenta nuevamente en unos segundos.";
  }
  if (code === "LLM_TIMEOUT" || code === "PROVIDER_TIMEOUT" || status === 504) {
    return "La generación IA superó el tiempo límite de espera. Intenta con menos preguntas o un texto más breve.";
  }
  if (
    code === "LLM_INVALID_RESPONSE" ||
    code === "PROVIDER_RESPONSE_FORMAT_ERROR"
  ) {
    return "El proveedor IA devolvió una respuesta incompleta o con formato inválido. Intenta nuevamente o reduce la cantidad de preguntas.";
  }
  if (code === "CONTENT_GENERATION_UNAVAILABLE" || status === 503) {
    return (
      message ||
      "La generación automática con IA no está configurada en este entorno. Usa 'Crear pregunta manual'."
    );
  }
  if (
    /failed to fetch|networkerror|load failed|econnrefused/i.test(message)
  ) {
    return (
      "No se pudo conectar con el servicio de generación IA. " +
      "Verifica tu conexión o intenta nuevamente en unos segundos; también puedes usar 'Crear pregunta manual'."
    );
  }
  if (message.trim().length > 0) {
    return message;
  }
  return "No se pudo completar la generación automática. Puedes reintentar o crear una pregunta manual.";
}
