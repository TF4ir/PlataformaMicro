"""Pure, memory-only PDF and PPTX curriculum document extractor for inline Lambda execution.

Enforces defense-in-depth limits prior to reading or passing content to an LLM:
- Allowed extensions strictly: `.pdf` and `.pptx`
- Max upload size: `10 MB` (rejects oversized payloads with 413)
- Magic byte validation (`%PDF-` for PDF; `PK\x03\x04` + `ppt/slides/` for PPTX)
- ZIP bomb protection on PPTX (`<= 25 MB` uncompressed, ratio `<= 30x`, `<= 5000` entries)
- Max pages/slides processed: `30` (explicitly reports `was_truncated` & counts)
- Sanitized prompt text capped at `24_000` characters
- Rejects scanned / empty documents with `< 120` useful characters (`422 EMPTY_OR_SCANNED_DOCUMENT`)
- Never writes uploaded binaries to disk or object storage
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import re
import time
import zipfile
from dataclasses import dataclass
from typing import Literal

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pypdf import PdfReader
from pypdf.errors import EmptyFileError, FileNotDecryptedError, PdfReadError

from app.content_generation.exceptions import (
    ContentGenerationError,
    FileTooLargeError,
)

logger = logging.getLogger(__name__)
from app.content_generation.schemas.extracted_document import (
    DocumentType,
    DocumentUnitType,
    ExtractedDocument,
    ExtractedUnit,
    ExtractionMetadata,
)
from app.content_generation.services.document_validation import (
    MAX_ZIP_COMPRESSION_RATIO,
    MAX_ZIP_ENTRIES,
    PDF_MAGIC_BYTES,
    ZIP_MAGIC_EMPTY_OR_SPANNED,
)

ALLOWED_DOCUMENT_EXTENSIONS: frozenset[str] = frozenset({".pdf", ".pptx"})
PDF_MIME_TYPE = "application/pdf"
PPTX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
)

MAX_INLINE_UPLOAD_BYTES: int = 10 * 1024 * 1024  # 10 MB
MAX_PPTX_UNCOMPRESSED_BYTES: int = 25 * 1024 * 1024  # 25 MB
MAX_PAGES_OR_SLIDES: int = 30
MAX_PROMPT_CHARS: int = 24_000
MIN_USEFUL_TEXT_CHARS: int = 120

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_MULTI_SPACE_RE = re.compile(r"[ \t]+")
_MULTI_NEWLINE_RE = re.compile(r"\n{3,}")


class EmptyOrScannedDocumentError(ContentGenerationError):
    """Raised when extracted selectable text is insufficient (< 120 chars)."""

    def __init__(
        self,
        message_safe: str = (
            "El documento no contiene suficiente texto seleccionable (mínimo 120 caracteres). "
            "Si se trata de un PDF escaneado o con solo imágenes, por favor sube un archivo con texto "
            "digital seleccionable o pega el contenido curricular manualmente."
        ),
        details: dict[str, object] | None = None,
    ) -> None:
        super().__init__(
            message_safe=message_safe,
            code="EMPTY_OR_SCANNED_DOCUMENT",
            status_code=422,
            details=details,
        )


class InvalidInlineDocumentError(ContentGenerationError):
    """Raised when uploaded file violates extension, magic signature, or structure limits."""

    def __init__(
        self,
        message_safe: str,
        code: str = "INVALID_DOCUMENT_FILE",
        details: dict[str, object] | None = None,
    ) -> None:
        super().__init__(
            message_safe=message_safe,
            code=code,
            status_code=422,
            details=details,
        )


@dataclass(frozen=True)
class DocumentExtractionResult:
    """Sanitized document extraction output and telemetry."""

    source_type: Literal["pdf", "pptx", "text"]
    filename_sanitized: str
    mime_type: str
    file_size_bytes: int
    file_checksum: str
    pages_or_slides_total: int
    pages_or_slides_processed: int
    extracted_chars: int
    was_truncated: bool
    extracted_text: str
    document: ExtractedDocument


def sanitize_filename(raw_filename: str | None) -> str:
    """Produce a safe filesystem/audit-safe ASCII filename without path components."""
    base = os.path.basename((raw_filename or "").strip())
    if not base:
        return "material_curricular"
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", base)
    return cleaned[:120] or "material_curricular"


def sanitize_extracted_text(text: str) -> str:
    """Strip unsafe control characters and collapse noisy whitespace."""
    cleaned = _CONTROL_CHARS_RE.sub("", text or "")
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned)
    cleaned = _MULTI_NEWLINE_RE.sub("\n\n", cleaned)
    return cleaned.strip()


def _inspect_pptx_zip_safety(file_bytes: bytes) -> None:
    """Validate PPTX magic signature, ZIP bomb thresholds, and `ppt/slides/` structure."""
    if not any(file_bytes.startswith(m) for m in ZIP_MAGIC_EMPTY_OR_SPANNED):
        raise InvalidInlineDocumentError(
            "La firma binaria del archivo no corresponde a una presentación PPTX válida.",
            code="INVALID_FILE_SIGNATURE",
        )

    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as zf:
            infos = zf.infolist()
            if not infos:
                raise InvalidInlineDocumentError(
                    "El archivo PPTX está vacío y no contiene entradas internas.",
                    code="INVALID_FILE_SIGNATURE",
                )
            if len(infos) > MAX_ZIP_ENTRIES:
                raise InvalidInlineDocumentError(
                    f"El archivo PPTX supera el máximo permitido de {MAX_ZIP_ENTRIES} entradas.",
                    code="ZIP_BOMB_DETECTED",
                )

            total_uncompressed = 0
            compressed_size = max(len(file_bytes), 1)
            names: set[str] = set()

            for info in infos:
                entry = info.filename.replace("\\", "/")
                if entry.startswith("/") or ".." in entry.split("/"):
                    raise InvalidInlineDocumentError(
                        "Ruta maliciosa detectada dentro del archivo PPTX.",
                        code="ZIP_BOMB_DETECTED",
                    )
                names.add(entry)
                total_uncompressed += max(0, info.file_size)

                if total_uncompressed > MAX_PPTX_UNCOMPRESSED_BYTES:
                    raise InvalidInlineDocumentError(
                        "El archivo PPTX supera el límite seguro de descompresión (25 MB).",
                        code="ZIP_BOMB_DETECTED",
                        details={"limit_bytes": MAX_PPTX_UNCOMPRESSED_BYTES},
                    )

                lower_entry = entry.lower()
                if lower_entry.endswith(("vbaproject.bin", "vbadata.xml")):
                    raise InvalidInlineDocumentError(
                        "El archivo PPTX contiene macros VBA no permitidas.",
                        code="INVALID_FILE_SIGNATURE",
                    )
                if re.search(
                    r"\.(exe|bat|cmd|sh|vbs|js|ps1|scr|jar|com|pif|dll|hta|cpl|wsf)$",
                    lower_entry,
                ):
                    raise InvalidInlineDocumentError(
                        "El archivo PPTX contiene scripts o ejecutables embebidos prohibidos.",
                        code="INVALID_FILE_SIGNATURE",
                    )

            ratio = total_uncompressed / compressed_size
            if ratio > MAX_ZIP_COMPRESSION_RATIO:
                raise InvalidInlineDocumentError(
                    "El archivo PPTX presenta una tasa de compresión anómala (posible ZIP bomb).",
                    code="ZIP_BOMB_DETECTED",
                )

            has_content_types = "[Content_Types].xml" in names
            has_slides_dir = any(
                n.startswith("ppt/slides/") and n.endswith(".xml") for n in names
            )
            if not has_content_types or not has_slides_dir:
                raise InvalidInlineDocumentError(
                    "El archivo ZIP no contiene la estructura OpenXML de diapositivas PowerPoint (ppt/slides/).",
                    code="INVALID_FILE_SIGNATURE",
                )
    except zipfile.BadZipFile as exc:
        raise InvalidInlineDocumentError(
            "El archivo PPTX está dañado o no es un contenedor ZIP válido.",
            code="CORRUPT_DOCUMENT",
        ) from exc


def _extract_shape_fragments(shape: object, fragments: list[str]) -> bool:
    """Recursively collect text from shapes, tables, and groups in a slide."""
    has_table = False
    if getattr(shape, "has_text_frame", False):
        tf = getattr(shape, "text_frame", None)
        if tf and tf.text:
            cleaned = sanitize_extracted_text(tf.text)
            if cleaned:
                fragments.append(cleaned)

    if getattr(shape, "has_table", False):
        table = getattr(shape, "table", None)
        if table:
            has_table = True
            for row in table.rows:
                cells = [
                    " ".join((cell.text or "").split()).replace("|", "\\|")
                    for cell in row.cells
                ]
                row_line = " | ".join(cells)
                if row_line.replace("|", "").replace("\\", "").strip():
                    fragments.append(f"| {row_line} |")

    shape_type = getattr(shape, "shape_type", None)
    if shape_type == MSO_SHAPE_TYPE.GROUP or hasattr(shape, "shapes"):
        for child in getattr(shape, "shapes", []):
            if _extract_shape_fragments(child, fragments):
                has_table = True

    return has_table


def _finalize_units_within_budget(
    raw_units: list[ExtractedUnit],
    *,
    total_units_count: int,
    doc_type: DocumentType,
    filename_sanitized: str,
    mime_type: str,
    file_size_bytes: int,
    checksum: str,
    unit_cap_truncated: bool,
) -> tuple[list[ExtractedUnit], str, bool, int]:
    """Enforce 24k prompt character limit and minimum 120 useful characters across units."""
    bounded_units: list[ExtractedUnit] = []
    formatted_chunks: list[str] = []
    useful_chars_total = 0
    remaining_chars = MAX_PROMPT_CHARS
    chars_truncated = False

    for unit in raw_units:
        text = unit.text.strip()
        if not text:
            continue
        useful_chars_total += len(re.sub(r"\s+", "", text))
        if remaining_chars <= 0:
            chars_truncated = True
            break

        if len(text) > remaining_chars:
            text = text[:remaining_chars].rstrip()
            chars_truncated = True

        remaining_chars -= len(text)
        bounded_unit = ExtractedUnit(
            type=unit.type,
            index=unit.index,
            text=text,
            character_count=len(text),
            word_count=len(text.split()),
            has_tables=unit.has_tables,
        )
        bounded_units.append(bounded_unit)

        label = "Página" if doc_type == DocumentType.PDF else "Diapositiva"
        formatted_chunks.append(f"--- [{label} {unit.index}] ---\n{text}")

    combined_text = "\n\n".join(formatted_chunks).strip()
    if len(combined_text) > MAX_PROMPT_CHARS:
        combined_text = combined_text[:MAX_PROMPT_CHARS].rstrip()
        chars_truncated = True

    if useful_chars_total < MIN_USEFUL_TEXT_CHARS or not bounded_units:
        raise EmptyOrScannedDocumentError(
            details={
                "filename": filename_sanitized,
                "pages_or_slides_total": total_units_count,
                "extracted_useful_chars": useful_chars_total,
                "min_required_chars": MIN_USEFUL_TEXT_CHARS,
            }
        )

    was_truncated = unit_cap_truncated or chars_truncated
    return bounded_units, combined_text, was_truncated, len(combined_text)


def extract_document_from_bytes(
    *,
    file_bytes: bytes,
    filename: str | None,
) -> DocumentExtractionResult:
    """Validate and extract sanitized text purely in memory from `.pdf` or `.pptx` bytes."""
    clean_name = sanitize_filename(filename)
    _, ext = os.path.splitext(clean_name.lower())

    if ext not in ALLOWED_DOCUMENT_EXTENSIONS:
        raise InvalidInlineDocumentError(
            f"Extensión '{ext or 'desconocida'}' no permitida. Solo se aceptan archivos .pdf o .pptx.",
            code="UNSUPPORTED_FILE_EXTENSION",
            details={"filename": clean_name, "extension": ext},
        )

    file_size = len(file_bytes)
    if file_size == 0:
        raise InvalidInlineDocumentError(
            "El archivo subido está vacío (0 bytes).",
            code="INVALID_FILE_SIGNATURE",
        )
    if file_size > MAX_INLINE_UPLOAD_BYTES:
        raise FileTooLargeError(
            f"El archivo supera el límite máximo de 10 MB para generación inmediata ({file_size} bytes).",
            details={"file_size_bytes": file_size, "limit_bytes": MAX_INLINE_UPLOAD_BYTES},
        )

    checksum = hashlib.sha256(file_bytes).hexdigest()

    if ext == ".pdf":
        if not file_bytes.startswith(PDF_MAGIC_BYTES):
            raise InvalidInlineDocumentError(
                "El archivo no tiene una firma binaria PDF válida (%PDF-).",
                code="INVALID_FILE_SIGNATURE",
            )
        return _extract_pdf_bytes(
            file_bytes=file_bytes,
            filename_sanitized=clean_name,
            checksum=checksum,
        )

    _inspect_pptx_zip_safety(file_bytes)
    return _extract_pptx_bytes(
        file_bytes=file_bytes,
        filename_sanitized=clean_name,
        checksum=checksum,
    )


def _extract_pdf_bytes(
    *,
    file_bytes: bytes,
    filename_sanitized: str,
    checksum: str,
) -> DocumentExtractionResult:
    started_at = time.monotonic()
    stream = io.BytesIO(file_bytes)
    try:
        reader = PdfReader(stream)
    except (PdfReadError, EmptyFileError, ValueError, KeyError) as exc:
        raise InvalidInlineDocumentError(
            "No se pudo leer el archivo PDF; verifica que no esté corrupto.",
            code="CORRUPT_DOCUMENT",
        ) from exc

    if reader.is_encrypted:
        try:
            if reader.decrypt("") == 0:
                raise InvalidInlineDocumentError(
                    "El PDF está protegido con contraseña. Desbloquéalo antes de subirlo.",
                    code="ENCRYPTED_DOCUMENT",
                )
        except InvalidInlineDocumentError:
            raise
        except Exception as exc:
            raise InvalidInlineDocumentError(
                "El PDF está cifrado y no pudo ser procesado.",
                code="ENCRYPTED_DOCUMENT",
            ) from exc

    try:
        total_pages = len(reader.pages)
    except FileNotDecryptedError as exc:
        raise InvalidInlineDocumentError(
            "El PDF está protegido con contraseña.",
            code="ENCRYPTED_DOCUMENT",
        ) from exc

    if total_pages == 0:
        raise EmptyOrScannedDocumentError(details={"filename": filename_sanitized})

    pages_to_process = min(total_pages, MAX_PAGES_OR_SLIDES)
    unit_cap_truncated = total_pages > MAX_PAGES_OR_SLIDES
    raw_units: list[ExtractedUnit] = []

    for idx in range(pages_to_process):
        try:
            raw_text = reader.pages[idx].extract_text() or ""
        except FileNotDecryptedError as exc:
            raise InvalidInlineDocumentError(
                "El contenido de una página del PDF está protegido con contraseña.",
                code="ENCRYPTED_DOCUMENT",
            ) from exc
        except Exception:  # noqa: BLE001
            raw_text = ""

        cleaned = sanitize_extracted_text(raw_text)
        raw_units.append(
            ExtractedUnit(
                type=DocumentUnitType.PAGE,
                index=idx + 1,
                text=cleaned,
                character_count=len(cleaned),
                word_count=len(cleaned.split()) if cleaned else 0,
                has_tables="\t" in raw_text,
            )
        )

    bounded_units, combined_text, was_truncated, extracted_chars = (
        _finalize_units_within_budget(
            raw_units,
            total_units_count=total_pages,
            doc_type=DocumentType.PDF,
            filename_sanitized=filename_sanitized,
            mime_type=PDF_MIME_TYPE,
            file_size_bytes=len(file_bytes),
            checksum=checksum,
            unit_cap_truncated=unit_cap_truncated,
        )
    )

    doc = ExtractedDocument(
        document_type=DocumentType.PDF,
        original_filename=filename_sanitized,
        total_units=len(bounded_units),
        units=bounded_units,
        extraction_metadata=ExtractionMetadata(
            file_size_bytes=len(file_bytes),
            file_checksum=checksum,
            mime_type=PDF_MIME_TYPE,
            requires_ocr=False,
            processing_time_seconds=round(time.monotonic() - started_at, 4),
        ),
    )

    return DocumentExtractionResult(
        source_type="pdf",
        filename_sanitized=filename_sanitized,
        mime_type=PDF_MIME_TYPE,
        file_size_bytes=len(file_bytes),
        file_checksum=checksum,
        pages_or_slides_total=total_pages,
        pages_or_slides_processed=pages_to_process,
        extracted_chars=extracted_chars,
        was_truncated=was_truncated,
        extracted_text=combined_text,
        document=doc,
    )


def _extract_pptx_bytes(
    *,
    file_bytes: bytes,
    filename_sanitized: str,
    checksum: str,
) -> DocumentExtractionResult:
    started_at = time.monotonic()
    stream = io.BytesIO(file_bytes)
    try:
        presentation = Presentation(stream)
        slides = list(presentation.slides)
    except Exception as exc:
        raise InvalidInlineDocumentError(
            "No se pudo interpretar la estructura de la presentación PPTX.",
            code="CORRUPT_DOCUMENT",
        ) from exc

    total_slides = len(slides)
    if total_slides == 0:
        raise EmptyOrScannedDocumentError(details={"filename": filename_sanitized})

    slides_to_process = min(total_slides, MAX_PAGES_OR_SLIDES)
    unit_cap_truncated = total_slides > MAX_PAGES_OR_SLIDES
    raw_units: list[ExtractedUnit] = []

    for idx in range(slides_to_process):
        slide = slides[idx]
        fragments: list[str] = []
        has_tables = False
        for shape in slide.shapes:
            try:
                if _extract_shape_fragments(shape, fragments):
                    has_tables = True
            except Exception as exc:  # noqa: BLE001
                logger.debug("Skipping unreadable PPTX shape on slide %d: %s", idx + 1, exc)
                continue

        # Extract speaker notes when present
        try:
            if getattr(slide, "has_notes_slide", False):
                notes_slide = slide.notes_slide
                notes_tf = getattr(notes_slide, "notes_text_frame", None)
                if notes_tf and notes_tf.text:
                    notes_clean = sanitize_extracted_text(notes_tf.text)
                    if notes_clean:
                        fragments.append(f"[Notas]: {notes_clean}")
        except Exception as exc:  # noqa: BLE001
            logger.debug("Skipping unreadable PPTX notes on slide %d: %s", idx + 1, exc)

        slide_text = "\n".join(fragments).strip()
        raw_units.append(
            ExtractedUnit(
                type=DocumentUnitType.SLIDE,
                index=idx + 1,
                text=slide_text,
                character_count=len(slide_text),
                word_count=len(slide_text.split()) if slide_text else 0,
                has_tables=has_tables,
            )
        )

    bounded_units, combined_text, was_truncated, extracted_chars = (
        _finalize_units_within_budget(
            raw_units,
            total_units_count=total_slides,
            doc_type=DocumentType.PPTX,
            filename_sanitized=filename_sanitized,
            mime_type=PPTX_MIME_TYPE,
            file_size_bytes=len(file_bytes),
            checksum=checksum,
            unit_cap_truncated=unit_cap_truncated,
        )
    )

    doc = ExtractedDocument(
        document_type=DocumentType.PPTX,
        original_filename=filename_sanitized,
        total_units=len(bounded_units),
        units=bounded_units,
        extraction_metadata=ExtractionMetadata(
            file_size_bytes=len(file_bytes),
            file_checksum=checksum,
            mime_type=PPTX_MIME_TYPE,
            requires_ocr=False,
            processing_time_seconds=round(time.monotonic() - started_at, 4),
        ),
    )

    return DocumentExtractionResult(
        source_type="pptx",
        filename_sanitized=filename_sanitized,
        mime_type=PPTX_MIME_TYPE,
        file_size_bytes=len(file_bytes),
        file_checksum=checksum,
        pages_or_slides_total=total_slides,
        pages_or_slides_processed=slides_to_process,
        extracted_chars=extracted_chars,
        was_truncated=was_truncated,
        extracted_text=combined_text,
        document=doc,
    )


def extract_document_from_text(raw_text: str) -> DocumentExtractionResult:
    """Wrap sanitized pasted curriculum text as an ExtractedDocument for inline generation."""
    started_at = time.monotonic()
    cleaned = sanitize_extracted_text(raw_text)
    useful = len(re.sub(r"\s+", "", cleaned))
    if useful < MIN_USEFUL_TEXT_CHARS:
        raise EmptyOrScannedDocumentError(
            message_safe=(
                "El texto curricular ingresado es demasiado breve (mínimo 120 caracteres útiles) "
                "para generar preguntas con sustento."
            ),
            details={"extracted_useful_chars": useful, "min_required_chars": MIN_USEFUL_TEXT_CHARS},
        )

    was_truncated = len(cleaned) > MAX_PROMPT_CHARS
    bounded = cleaned[:MAX_PROMPT_CHARS].rstrip() if was_truncated else cleaned
    raw_bytes = bounded.encode("utf-8")
    checksum = hashlib.sha256(raw_bytes).hexdigest()

    unit = ExtractedUnit(
        type=DocumentUnitType.PAGE,
        index=1,
        text=bounded,
        character_count=len(bounded),
        word_count=len(bounded.split()),
        has_tables=False,
    )
    doc = ExtractedDocument(
        document_type=DocumentType.PDF,
        original_filename="texto_curricular_manual.txt",
        total_units=1,
        units=[unit],
        extraction_metadata=ExtractionMetadata(
            file_size_bytes=len(raw_bytes),
            file_checksum=checksum,
            mime_type=PDF_MIME_TYPE,
            requires_ocr=False,
            processing_time_seconds=round(time.monotonic() - started_at, 4),
        ),
    )

    return DocumentExtractionResult(
        source_type="text",
        filename_sanitized="texto_curricular_manual.txt",
        mime_type=PDF_MIME_TYPE,
        file_size_bytes=len(raw_bytes),
        file_checksum=checksum,
        pages_or_slides_total=1,
        pages_or_slides_processed=1,
        extracted_chars=len(bounded),
        was_truncated=was_truncated,
        extracted_text=bounded,
        document=doc,
    )
