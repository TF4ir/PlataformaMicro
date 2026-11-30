export const MAX_INLINE_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MIN_SOURCE_TEXT_USEFUL_CHARS = 120;
export const MAX_SOURCE_TEXT_CHARS = 24_000;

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
  if (message.trim().length > 0) {
    return message;
  }
  return "No se pudo completar la generación automática. Puedes reintentar o crear una pregunta manual.";
}
