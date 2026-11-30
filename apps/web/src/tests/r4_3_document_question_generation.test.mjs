/**
 * R4.3 Frontend Unit & UI Contract Tests:
 * - Client-side PDF/PPTX file validation (<= 10 MB, extension allow-list, empty guard)
 * - Source text useful-character validation (>= 120 useful chars, <= 24,000 chars)
 * - RFC 7807 actionable error mapping (EMPTY_OR_SCANNED_DOCUMENT, FILE_TOO_LARGE / 413)
 * - UI checks confirming worker pause removal & exposure of upload/text/manual authoring
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  MAX_INLINE_DOCUMENT_BYTES,
  MAX_SOURCE_TEXT_CHARS,
  MIN_SOURCE_TEXT_USEFUL_CHARS,
  formatInlineGenerationError,
  validateInlineDocumentFile,
  validateSourceTextInput,
} from "../lib/document-upload.ts";

function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("R4.3: Validación de subida documental y errores accionables", () => {
  test("1. Acepta archivos .pdf y .pptx válidos <= 10 MB y rechaza otros formatos o tamaños", () => {
    assert.deepEqual(
      validateInlineDocumentFile({ name: "Guia_Mitosis.PDF", size: 256_000 }),
      { valid: true, extension: ".pdf" },
    );
    assert.deepEqual(
      validateInlineDocumentFile({ name: "Clase5.pptx", size: 1_500_000 }),
      { valid: true, extension: ".pptx" },
    );

    const badExt = validateInlineDocumentFile({ name: "apuntes.docx", size: 100_000 });
    assert.equal(badExt.valid, false);
    assert.match(badExt.error || "", /\.pdf o \.pptx/);

    const empty = validateInlineDocumentFile({ name: "vacio.pdf", size: 0 });
    assert.equal(empty.valid, false);

    const oversized = validateInlineDocumentFile({
      name: "grande.pdf",
      size: MAX_INLINE_DOCUMENT_BYTES + 1,
    });
    assert.equal(oversized.valid, false);
    assert.match(oversized.error || "", /10 MB/);
  });

  test("2. Valida longitud útil de texto curricular (>= 120 útiles y <= 24,000)", () => {
    const shortRes = validateSourceTextInput("   Demasiado corto   ");
    assert.equal(shortRes.valid, false);
    assert.match(shortRes.error || "", new RegExp(String(MIN_SOURCE_TEXT_USEFUL_CHARS)));

    const tooLong = "a".repeat(MAX_SOURCE_TEXT_CHARS + 10);
    const longRes = validateSourceTextInput(tooLong);
    assert.equal(longRes.valid, false);

    const validText =
      "La mitosis comprende profase, metafase, anafase y telofase para repartir equitativamente los cromosomas replicados entre dos células hijas idénticas.";
    const okRes = validateSourceTextInput(validText);
    assert.equal(okRes.valid, true);
    assert.ok(okRes.usefulChars >= MIN_SOURCE_TEXT_USEFUL_CHARS);
  });

  test("3. Mapea errores del backend en mensajes accionables para el docente", () => {
    const scannedErr = Object.assign(new Error("scanned"), {
      code: "EMPTY_OR_SCANNED_DOCUMENT",
      status: 422,
    });
    const scannedMsg = formatInlineGenerationError(scannedErr);
    assert.match(scannedMsg, /Pegar texto curricular/);
    assert.match(scannedMsg, /manual/);

    const bigErr = Object.assign(new Error("payload too large"), {
      code: "FILE_TOO_LARGE",
      status: 413,
    });
    assert.match(formatInlineGenerationError(bigErr), /10 MB/);

    for (const [code, status, pattern] of [
      ["LLM_AUTH_ERROR", 502, /credencial|manual/i],
      ["LLM_MODEL_UNAVAILABLE", 502, /modelo.*no está disponible|manual/i],
      ["LLM_RATE_LIMITED", 429, /límite de solicitudes/i],
      ["LLM_TIMEOUT", 504, /tiempo límite/i],
      ["LLM_INVALID_RESPONSE", 502, /formato inválido/i],
      ["CONTENT_GENERATION_UNAVAILABLE", 503, /Crear pregunta manual/i],
    ]) {
      const msg = formatInlineGenerationError(Object.assign(new Error(""), { code, status }));
      assert.match(msg, pattern, `Mensaje faltante para ${code}`);
    }
  });
});

describe("R4.3: Contratos de interfaz en /teacher/questions y modales", () => {
  test("4. GenerateQuestionsModal habilita generación PDF/PPTX y texto curricular sin bloqueo pausado", () => {
    const modalSrc = source("../app/teacher/questions/components/GenerateQuestionsModal.tsx");
    assert.doesNotMatch(modalSrc, /Carga pausada durante la transición/);
    assert.match(modalSrc, /Subir PDF \/ PPTX/);
    assert.match(modalSrc, /Pegar texto curricular/);
    assert.match(modalSrc, /generateQuestionsFromFile/);
    assert.match(modalSrc, /generateQuestionsFromText/);
  });

  test("5. TeacherQuestionsPage y ManualQuestionModal exponen creación/edición manual y acceso a /teacher/activities", () => {
    const pageSrc = source("../app/teacher/questions/page.tsx");
    const manualModalSrc = source("../app/teacher/questions/components/ManualQuestionModal.tsx");
    assert.match(pageSrc, /Crear pregunta manual/);
    assert.match(pageSrc, /\/teacher\/activities/);
    assert.match(pageSrc, /ManualQuestionModal/);
    assert.match(manualModalSrc, /onCreate/);
    assert.match(manualModalSrc, /onUpdate/);
  });
});
