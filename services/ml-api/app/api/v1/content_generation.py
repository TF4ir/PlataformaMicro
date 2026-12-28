"""REST API endpoints for curriculum content generation, draft quarantine, and teacher question editor.

Implements ADR-0004 & Milestone M3:
- POST /api/v1/content-generation/jobs (HTTP 202 Accepted)
- GET /api/v1/content-generation/jobs (HTTP 200 OK)
- GET /api/v1/content-generation/jobs/{job_id} (HTTP 200 OK)
- GET /api/v1/content-generation/jobs/{job_id}/drafts (HTTP 200 OK)
- PATCH /api/v1/content-generation/drafts/{draft_id} (HTTP 200 OK)
- POST /api/v1/content-generation/drafts/{draft_id}/approve (HTTP 200 OK)
- POST /api/v1/content-generation/jobs/{job_id}/approve (HTTP 200 OK)
- POST /api/v1/content-generation/drafts/{draft_id}/reject (HTTP 200 OK)
- GET /api/v1/content-generation/courses (HTTP 200 OK)
- GET /api/v1/content-generation/courses/{course_id}/knowledge-components (HTTP 200 OK)
- GET /api/v1/content-generation/questions (HTTP 200 OK)
- POST /api/v1/content-generation/upload-material (HTTP 200 OK)

Enforces:
- Multi-tenant isolation by institutional boundary.
- Teacher and admin role-based authorization.
- Parametrized PostgreSQL persistence and draft quarantine.
- RFC 7807 Problem Details on domain errors.
- Strict optimistic concurrency and transactional publication into canonical questions.
"""

import hashlib
import json
import logging
import os
import re
import unicodedata
import uuid
from datetime import datetime
from typing import Annotated, Any

import asyncpg
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from pydantic import BaseModel, ConfigDict, Field

from app.content_generation.dependencies import (
    get_database_pool,
    get_draft_repository,
    get_job_repository,
    get_publication_service,
    get_question_generation_service,
    get_storage_client,
)
from app.content_generation.document_extractor import (
    MAX_INLINE_UPLOAD_BYTES,
    DocumentExtractionResult,
    extract_document_from_bytes,
    extract_document_from_text,
)
from app.content_generation.exceptions import (
    ConcurrencyConflictError,
    ContentGenerationError,
    InvalidJobStateTransitionError,
)
from app.content_generation.infrastructure.postgres_draft_repository import (
    _row_to_draft,
)
from app.content_generation.infrastructure.postgres_job_repository import (
    _row_to_job,
)
from app.content_generation.providers.factory import get_llm_provider
from app.content_generation.providers.prompts import PROMPT_VERSION
from app.content_generation.repositories.draft_repository import (
    DraftRepositoryProtocol,
)
from app.content_generation.repositories.job_repository import (
    ContentGenerationJobRecord,
    JobRepositoryProtocol,
)
from app.content_generation.repositories.storage_client import (
    InMemoryStorageClient,
    StorageClientProtocol,
)
from app.content_generation.schemas.generated_questions import (
    HTML_TAG_PATTERN,
    BloomTaxonomy,
    GeneratedQuestionDraft,
    GenerationContext,
    QuestionDraftRecord,
    compute_draft_content_hash,
)
from app.content_generation.services.document_validation import (
    MAX_FILE_SIZE_BYTES,
    PDF_MAGIC_BYTES,
    ZIP_MAGIC_BYTES,
    validate_storage_authorization,
)
from app.content_generation.services.prompt_guard import (
    burst_rate_limiter,
    enforce_generation_rate_limit,
    inspect_document_for_prompt_injection,
    validate_and_sanitize_teacher_instructions,
)
from app.content_generation.services.publication_service import (
    DraftPublicationService,
    _validate_draft_content_for_approval,
)
from app.content_generation.services.question_generation_service import (
    QuestionGenerationService,
)
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/content-generation", tags=["Generación de Contenido Docente"])


# ==============================================================================
# Request and Response Pydantic v2 Schemas
# ==============================================================================


class CreateGenerationJobRequest(BaseModel):
    """Payload to request assisted question generation from uploaded curriculum materials."""

    model_config = ConfigDict(extra="forbid")

    storage_path: str = Field(
        ...,
        description="Ruta relativa del archivo en el bucket privado teacher-materials",
    )
    original_filename: str = Field(
        ...,
        min_length=1,
        description="Nombre original del archivo PDF o PPTX cargado",
    )
    mime_type: str = Field(
        ...,
        description="Tipo MIME verificado del documento",
    )
    file_size_bytes: int = Field(
        ...,
        ge=1,
        le=31457280,
        description="Tamaño del archivo en bytes (límite 30 MB)",
    )
    file_checksum: str = Field(
        ...,
        min_length=32,
        description="Hash SHA-256 del contenido del archivo para integridad e idempotencia",
    )
    course_id: str | None = Field(
        default=None,
        description="UUID del curso curricular asociado (opcional)",
    )
    unit_id: str | None = Field(
        default=None,
        description="UUID de la unidad curricular (opcional)",
    )
    storage_bucket: str = Field(
        default="teacher-materials",
        description="Nombre del bucket privado en Supabase Storage",
    )
    target_num_questions: int = Field(
        default=5,
        ge=1,
        le=20,
        description="Número de reactivos solicitados",
    )
    provider: str = Field(
        default="mock",
        description="Proveedor LLM seleccionado",
    )
    model_id: str = Field(
        default="mock-v1",
        description="Identificador del modelo LLM",
    )


class GenerationJobResponse(BaseModel):
    """Processing and lifecycle status telemetry for a content generation job."""

    model_config = ConfigDict(extra="forbid")

    job_id: str
    tenant_id: str
    course_id: str | None = None
    unit_id: str | None = None
    created_by: str
    status: str
    original_filename: str
    total_drafts_count: int = 0
    provider: str
    model_id: str
    error_code: str | None = None
    error_message_safe: str | None = None
    error_message: str | None = None
    created_at: datetime
    completed_at: datetime | None = None
    updated_at: datetime | None = None


class QuestionDraftOptionResponse(BaseModel):
    """An option or distractor within a generated draft question."""

    model_config = ConfigDict(extra="forbid")

    text: str
    is_correct: bool
    misconception_explanation: str | None = None


class QuestionDraftSourceReferenceResponse(BaseModel):
    """Provenance citation to the source document page or slide."""

    model_config = ConfigDict(extra="forbid")

    type: str
    index: int
    snippet: str


class QuestionDraftItem(BaseModel):
    """AI-generated question draft in quarantine awaiting teacher review."""

    model_config = ConfigDict(extra="forbid")

    id: str
    generation_job_id: str
    knowledge_component_id: str | None = None
    suggested_kc_name: str
    question_text: str
    explanation: str
    options: list[QuestionDraftOptionResponse]
    suggested_difficulty: float = 0.500
    suggested_bloom_level: str = "understand"
    source_references: list[QuestionDraftSourceReferenceResponse]
    status: str = "draft"
    approved_question_id: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    rejection_reason: str | None = None
    # Presentation aliases for frontend editor integration
    draft_id: str | None = None
    question_type: str = "single_choice"
    difficulty: float = 0.500
    bloom_taxonomy: str = "understand"
    correct_option: str | None = None


class UpdateQuestionDraftOption(BaseModel):
    """An option provided during teacher draft editing."""

    model_config = ConfigDict(extra="forbid")

    text: str = Field(..., min_length=1)
    is_correct: bool
    misconception_explanation: str | None = None


class UpdateQuestionDraftRequest(BaseModel):
    """Teacher edits to a question draft prior to approval."""

    model_config = ConfigDict(extra="forbid")

    question_text: str | None = Field(default=None, min_length=1)
    options: list[UpdateQuestionDraftOption] | None = Field(default=None, min_length=2, max_length=6)
    explanation: str | None = Field(default=None, min_length=1)
    suggested_difficulty: float | None = Field(default=None, ge=0.0, le=1.0)
    difficulty: float | None = Field(default=None, ge=0.0, le=1.0)
    suggested_bloom_level: str | None = None
    bloom_taxonomy: str | None = None
    knowledge_component_id: str | None = None
    expected_updated_at: datetime | None = None


class ApproveDraftRequest(BaseModel):
    """Optional payload when individually approving a draft."""

    model_config = ConfigDict(extra="forbid")

    knowledge_component_id: str | None = Field(
        default=None, description="UUID del Knowledge Component institucional a asociar"
    )


class ApproveDraftResponse(BaseModel):
    """Result of draft approval and canonical publication."""

    model_config = ConfigDict(extra="forbid")

    draft_id: str
    approved_question_id: str
    canonical_question_id: str | None = None
    status: str = "approved"
    message: str = "Borrador aprobado y publicado exitosamente en el banco canónico."


class BatchApproveDraftsRequest(BaseModel):
    """Request to batch approve question drafts for a job."""

    model_config = ConfigDict(extra="forbid")

    draft_ids: list[str] = Field(..., min_length=1)
    default_knowledge_component_id: str | None = Field(
        default=None,
        description="ID del componente de conocimiento por defecto para los borradores que no lo tengan asignado",
    )


class BatchApproveDraftsResponse(BaseModel):
    """Result of batch draft approval."""

    model_config = ConfigDict(extra="forbid")

    approved_count: int
    published_question_ids: list[str]


class RejectDraftRequest(BaseModel):
    """Payload when discarding a question draft."""

    model_config = ConfigDict(extra="forbid")

    rejection_reason: str | None = Field(default=None, max_length=500)
    reason: str | None = Field(default=None, max_length=500)

    def get_reason(self) -> str | None:
        return self.rejection_reason or self.reason


class KnowledgeComponentItem(BaseModel):
    """Institutional Knowledge Component available for question mapping."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    description: str | None = None
    unit_id: str | None = None
    unit_title: str | None = None
    difficulty_prior: float = 0.500


class CourseItem(BaseModel):
    """Academic course entity assigned to a teacher."""

    model_config = ConfigDict(extra="forbid")

    id: str
    code: str
    name: str
    description: str | None = None
    is_active: bool = True


class CanonicalOptionItem(BaseModel):
    """Option belonging to a canonical published question."""

    model_config = ConfigDict(extra="forbid")

    id: str
    option_text: str
    is_correct: bool
    order_index: int


class CanonicalQuestionItem(BaseModel):
    """Published canonical question from the questions table."""

    model_config = ConfigDict(extra="forbid")

    id: str
    tenant_id: str
    knowledge_component_id: str
    knowledge_component_name: str | None = None
    question_text: str
    question_type: str
    explanation: str
    difficulty: float
    is_active: bool
    created_by: str
    created_at: datetime
    options: list[CanonicalOptionItem]
    source_draft_id: str | None = None


class UploadMaterialResponse(BaseModel):
    """Metadata of an uploaded curriculum document."""

    model_config = ConfigDict(extra="forbid")

    storage_path: str
    storage_bucket: str = "teacher-materials"
    original_filename: str
    mime_type: str
    file_size_bytes: int
    file_checksum: str


class InlineExtractionSummary(BaseModel):
    """Telemetry returned after inline in-memory document extraction."""

    model_config = ConfigDict(extra="forbid")

    source_type: str
    filename_sanitized: str
    pages_or_slides_total: int
    pages_or_slides_processed: int
    extracted_chars: int
    was_truncated: bool


class InlineGenerationJobResponse(BaseModel):
    """Synchronous Lambda-safe response containing created job, extraction metadata, and drafts."""

    model_config = ConfigDict(extra="forbid")

    job: GenerationJobResponse
    extraction: InlineExtractionSummary
    drafts: list[QuestionDraftItem]
    message: str


class TextGenerationRequest(BaseModel):
    """Teacher payload for inline question generation from pasted curriculum text."""

    model_config = ConfigDict(extra="forbid")

    knowledge_component_id: str = Field(..., min_length=1)
    course_id: str | None = None
    source_text: str = Field(..., min_length=120, max_length=24000)
    question_count: int = Field(default=5, ge=1, le=10)
    difficulty: float | None = Field(default=None, ge=0.0, le=1.0)
    instructions: str | None = Field(default=None, max_length=1000)


class ManualQuestionCreateRequest(BaseModel):
    """Teacher payload to author and publish a canonical multiple-choice question directly."""

    model_config = ConfigDict(extra="forbid")

    knowledge_component_id: str = Field(..., min_length=1)
    question_text: str = Field(..., min_length=1)
    options: list[UpdateQuestionDraftOption] = Field(..., min_length=2, max_length=6)
    explanation: str = Field(..., min_length=1)
    difficulty: float = Field(default=0.500, ge=0.0, le=1.0)
    question_type: str = Field(
        default="multiple_choice",
        pattern="^(multiple_choice|single_choice|true_false)$",
    )


class ManualQuestionUpdateRequest(BaseModel):
    """Teacher payload to edit an existing canonical question in their authorized course."""

    model_config = ConfigDict(extra="forbid")

    knowledge_component_id: str | None = None
    question_text: str | None = Field(default=None, min_length=1)
    options: list[UpdateQuestionDraftOption] | None = Field(
        default=None, min_length=2, max_length=6
    )
    explanation: str | None = Field(default=None, min_length=1)
    difficulty: float | None = Field(default=None, ge=0.0, le=1.0)
    is_active: bool | None = None


# ==============================================================================
# Helper Mappers
# ==============================================================================


def _map_job_record_to_response(
    job: ContentGenerationJobRecord,
    drafts_count: int = 0,
) -> GenerationJobResponse:
    """Helper to convert domain record into API response schema."""
    return GenerationJobResponse(
        job_id=job.id,
        tenant_id=job.tenant_id,
        course_id=job.course_id,
        unit_id=job.unit_id,
        created_by=job.created_by,
        status=job.status,
        original_filename=job.original_filename,
        total_drafts_count=drafts_count,
        provider=job.provider,
        model_id=job.model_id,
        error_code=job.error_code,
        error_message_safe=job.error_message_safe,
        error_message=job.error_message_safe,
        created_at=job.created_at or datetime.now(),
        completed_at=job.completed_at,
        updated_at=job.updated_at,
    )


def _map_draft_record_to_item(d: QuestionDraftRecord) -> QuestionDraftItem:
    """Helper to serialize QuestionDraftRecord into QuestionDraftItem API response."""
    options_list = [
        QuestionDraftOptionResponse(
            text=opt["text"],
            is_correct=opt["is_correct"],
            misconception_explanation=opt.get("misconception_explanation"),
        )
        for opt in d.options
    ]
    source_refs_list = [
        QuestionDraftSourceReferenceResponse(
            type=ref["type"],
            index=ref["index"],
            snippet=ref.get("snippet", ""),
        )
        for ref in d.source_references
    ]
    correct_opt = next((opt["text"] for opt in d.options if opt.get("is_correct")), None)

    return QuestionDraftItem(
        id=d.id,
        draft_id=d.id,
        generation_job_id=d.generation_job_id,
        knowledge_component_id=d.knowledge_component_id,
        suggested_kc_name=d.suggested_kc_name,
        question_text=d.question_text,
        explanation=d.explanation,
        options=options_list,
        suggested_difficulty=d.suggested_difficulty,
        difficulty=d.suggested_difficulty,
        suggested_bloom_level=d.suggested_bloom_level,
        bloom_taxonomy=d.suggested_bloom_level,
        source_references=source_refs_list,
        status=d.status,
        approved_question_id=d.approved_question_id,
        created_at=d.created_at,
        updated_at=d.updated_at,
        reviewed_by=d.reviewed_by,
        reviewed_at=d.reviewed_at,
        rejection_reason=d.rejection_reason,
        question_type=d.question_type or "single_choice",
        correct_option=correct_opt,
    )


# ==============================================================================
# Endpoint Implementations
# ==============================================================================


@router.post(
    "/jobs",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=GenerationJobResponse,
    summary="Crear trabajo de generación de preguntas asistido por IA",
)
async def create_generation_job(
    request: CreateGenerationJobRequest,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
) -> GenerationJobResponse:
    """Enqueues a new content generation job in PostgreSQL after validating tenant and storage security."""
    if not settings.CONTENT_GENERATION_WORKER_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/content-generation-unavailable",
                "title": "CONTENT_GENERATION_UNAVAILABLE",
                "status": 503,
                "detail": (
                    "El procesamiento asíncrono de materiales curriculares no está disponible en este "
                    "entorno de ejecución (AWS Lambda sin worker activo en segundo plano). Los trabajos "
                    "no se encolan para evitar bloqueos permanentes."
                ),
                "code": "CONTENT_GENERATION_UNAVAILABLE",
            },
        )

    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para crear trabajos de generación.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    if request.storage_bucket != "teacher-materials":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/invalid-storage",
                "title": "Bucket No Permitido",
                "status": 400,
                "detail": "Los materiales docentes deben almacenarse en el bucket 'teacher-materials'.",
                "code": "INVALID_STORAGE_BUCKET",
            },
        )

    allowed_mimes = (
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    )
    if request.mime_type not in allowed_mimes:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/unsupported-media-type",
                "title": "Tipo de Medio No Soportado",
                "status": 415,
                "detail": "Solo se admiten documentos en formato PDF y presentaciones PPTX.",
                "code": "UNSUPPORTED_MIME_TYPE",
            },
        )

    try:
        validate_storage_authorization(
            storage_path=request.storage_path,
            tenant_id=user.tenant_id,
            storage_bucket=request.storage_bucket,
        )
    except ContentGenerationError as e:
        raise HTTPException(
            status_code=e.status_code,
            detail={
                "type": f"https://api.plataformamicro.edu.pe/errors/{e.code.lower().replace('_', '-')}",
                "title": e.code,
                "status": e.status_code,
                "detail": e.message_safe,
                "code": e.code,
            },
        ) from e

    effective_course_id = request.course_id
    if not effective_course_id:
        cleaned_path_segs = request.storage_path.strip().replace("\\", "/").strip("/").split("/")
        if len(cleaned_path_segs) >= 3 and cleaned_path_segs[1] != "general":
            effective_course_id = cleaned_path_segs[1]

    if (
        user.role == "teacher"
        and effective_course_id
        and effective_course_id not in user.authorized_course_ids
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Curso No Asignado",
                "status": 403,
                "detail": "El docente no tiene asignado el curso solicitado.",
                "code": "COURSE_NOT_ASSIGNED",
            },
        )

    new_job_id = str(uuid.uuid4())
    job_record = ContentGenerationJobRecord(
        id=new_job_id,
        tenant_id=user.tenant_id,
        created_by=user.user_id,
        storage_bucket=request.storage_bucket,
        storage_path=request.storage_path,
        original_filename=request.original_filename,
        mime_type=request.mime_type,
        file_size_bytes=request.file_size_bytes,
        file_checksum=request.file_checksum,
        status="queued",
        provider=request.provider,
        model_id=request.model_id,
        course_id=request.course_id,
        unit_id=request.unit_id,
    )

    try:
        created_job = await job_repo.create_job(job_record)
    except InvalidJobStateTransitionError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": "Conflicto de Idempotencia",
                "status": 409,
                "detail": e.message_safe,
                "code": "ACTIVE_JOB_ALREADY_EXISTS",
            },
        ) from e

    return _map_job_record_to_response(created_job, drafts_count=0)


@router.get(
    "/jobs",
    status_code=status.HTTP_200_OK,
    response_model=list[GenerationJobResponse],
    summary="Listar trabajos de generación de preguntas pertenecientes al docente",
)
async def list_generation_jobs(
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    draft_repo: Annotated[DraftRepositoryProtocol, Depends(get_draft_repository)],
    course_id: str | None = Query(default=None, description="Filtrar por curso"),
    status_filter: str | None = Query(default=None, alias="status", description="Filtrar por estado del trabajo"),
    limit: int = Query(default=50, ge=1, le=100, description="Límite de resultados"),
    offset: int = Query(default=0, ge=0, description="Desplazamiento para paginación"),
) -> list[GenerationJobResponse]:
    """Retrieve content generation jobs for the authenticated teacher, strictly isolated by tenant."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para consultar trabajos.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    if user.role == "teacher" and course_id and course_id not in user.authorized_course_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Curso No Asignado",
                "status": 403,
                "detail": "El docente no tiene asignado el curso solicitado.",
                "code": "COURSE_NOT_ASSIGNED",
            },
        )

    jobs, _ = await job_repo.list_jobs(
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
        course_id=course_id,
        status=status_filter,
        limit=limit,
        offset=offset,
    )

    items: list[GenerationJobResponse] = []
    for j in jobs:
        drafts = await draft_repo.get_drafts_by_job(job_id=j.id, tenant_id=user.tenant_id)
        items.append(_map_job_record_to_response(j, drafts_count=len(drafts)))
    return items


@router.get(
    "/jobs/{job_id}",
    status_code=status.HTTP_200_OK,
    response_model=GenerationJobResponse,
    summary="Consultar estado y telemetría de un trabajo de generación",
)
async def get_generation_job(
    job_id: str,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    draft_repo: Annotated[DraftRepositoryProtocol, Depends(get_draft_repository)],
) -> GenerationJobResponse:
    """Fetch status and metadata for a generation job, strictly isolated by tenant."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para consultar este trabajo.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    job = await job_repo.get_job(
        job_id=job_id,
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
    )
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Trabajo No Encontrado",
                "status": 404,
                "detail": f"El trabajo de generación con ID {job_id} no existe o no pertenece a su institución.",
                "code": "JOB_NOT_FOUND",
            },
        )

    drafts = await draft_repo.get_drafts_by_job(job_id=job_id, tenant_id=user.tenant_id)
    return _map_job_record_to_response(job, drafts_count=len(drafts))


@router.get(
    "/jobs/{job_id}/drafts",
    status_code=status.HTTP_200_OK,
    response_model=list[QuestionDraftItem],
    summary="Listar borradores de preguntas generados por un trabajo",
)
async def list_drafts_by_job(
    job_id: str,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    draft_repo: Annotated[DraftRepositoryProtocol, Depends(get_draft_repository)],
    status_filter: str | None = Query(default=None, alias="status", description="Filtrar por estado del borrador"),
    limit: int | None = Query(default=None, ge=1, le=100, description="Límite de resultados"),
    offset: int | None = Query(default=None, ge=0, description="Desplazamiento para paginación"),
) -> list[QuestionDraftItem]:
    """Retrieve question drafts safely quarantined for a given job and tenant."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para consultar borradores.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    job = await job_repo.get_job(
        job_id=job_id,
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
    )
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Trabajo No Encontrado",
                "status": 404,
                "detail": f"El trabajo de generación {job_id} no existe en su institución.",
                "code": "JOB_NOT_FOUND",
            },
        )

    drafts = await draft_repo.get_drafts_by_job(
        job_id=job_id,
        tenant_id=user.tenant_id,
        status=status_filter,
        limit=limit,
        offset=offset,
    )

    return [_map_draft_record_to_item(d) for d in drafts]


@router.patch(
    "/drafts/{draft_id}",
    status_code=status.HTTP_200_OK,
    response_model=QuestionDraftItem,
    summary="Editar borrador de pregunta antes de su publicación",
)
async def update_question_draft(
    draft_id: str,
    request: UpdateQuestionDraftRequest,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    draft_repo: Annotated[DraftRepositoryProtocol, Depends(get_draft_repository)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
) -> QuestionDraftItem:
    """Updates question draft content, validating structural rules and optimistic concurrency."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para editar borradores.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    # 1. Fetch draft checking tenant boundary
    draft = await draft_repo.get_draft_by_id(draft_id=draft_id, tenant_id=user.tenant_id)
    if not draft:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Borrador No Encontrado",
                "status": 404,
                "detail": f"El borrador de pregunta {draft_id} no existe en su institución.",
                "code": "DRAFT_NOT_FOUND",
            },
        )

    # 2. Check parent job and teacher course authorization
    job = await job_repo.get_job(
        job_id=draft.generation_job_id,
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
    )
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Trabajo No Encontrado",
                "status": 404,
                "detail": "El trabajo asociado al borrador no fue encontrado o no está autorizado.",
                "code": "JOB_NOT_FOUND",
            },
        )

    # 3. Check status is editable (draft or edited only; approved and rejected are terminal)
    if draft.status in ("approved", "rejected"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": "Borrador Ya Procesado",
                "status": 409,
                "detail": f"No se pueden modificar borradores en estado terminal '{draft.status}'.",
                "code": "DRAFT_ALREADY_REVIEWED",
            },
        )

    # 4. Content Validations:
    # 4a. Validate question_text if present
    if request.question_text is not None:
        stripped_q = request.question_text.strip()
        if not stripped_q:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/empty-question-text",
                    "title": "EMPTY_QUESTION_TEXT",
                    "status": 422,
                    "detail": "El enunciado de la pregunta no puede estar vacío.",
                    "code": "EMPTY_QUESTION_TEXT",
                },
            )
        if HTML_TAG_PATTERN.search(stripped_q):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/unprocessed-html",
                    "title": "UNPROCESSED_HTML_DETECTED",
                    "status": 422,
                    "detail": "El enunciado no puede contener etiquetas HTML sin procesar.",
                    "code": "UNPROCESSED_HTML_DETECTED",
                },
            )

    # 4b. Validate explanation if present
    if request.explanation is not None:
        stripped_exp = request.explanation.strip()
        if not stripped_exp:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/empty-explanation",
                    "title": "EMPTY_EXPLANATION",
                    "status": 422,
                    "detail": "La explicación formativa no puede estar vacía.",
                    "code": "EMPTY_EXPLANATION",
                },
            )
        if HTML_TAG_PATTERN.search(stripped_exp):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/unprocessed-html",
                    "title": "UNPROCESSED_HTML_DETECTED",
                    "status": 422,
                    "detail": "La explicación no puede contener etiquetas HTML sin procesar.",
                    "code": "UNPROCESSED_HTML_DETECTED",
                },
            )

    # 4c. Validate options if present
    options_data: list[dict[str, Any]] | None = None
    if request.options is not None:
        options_count = len(request.options)
        if not (2 <= options_count <= 6):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-options-count",
                    "title": "INVALID_OPTIONS_COUNT",
                    "status": 422,
                    "detail": f"Se requieren entre 2 y 6 alternativas (recibidas: {options_count}).",
                    "code": "INVALID_OPTIONS_COUNT",
                },
            )

        correct_count = sum(1 for opt in request.options if opt.is_correct)
        if correct_count != 1:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-correct-options-count",
                    "title": "INVALID_CORRECT_OPTIONS_COUNT",
                    "status": 422,
                    "detail": f"Debe existir exactamente 1 alternativa correcta (recibidas: {correct_count}).",
                    "code": "INVALID_CORRECT_OPTIONS_COUNT",
                },
            )

        seen_normalized: set[str] = set()
        options_data = []
        for opt in request.options:
            raw_text = opt.text.strip()
            if not raw_text:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/empty-option-text",
                        "title": "EMPTY_OPTION_TEXT",
                        "status": 422,
                        "detail": "El texto de la alternativa no puede estar vacío.",
                        "code": "EMPTY_OPTION_TEXT",
                    },
                )
            if HTML_TAG_PATTERN.search(raw_text):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/unprocessed-html",
                        "title": "UNPROCESSED_HTML_DETECTED",
                        "status": 422,
                        "detail": "El texto de la alternativa contiene etiquetas HTML sin procesar.",
                        "code": "UNPROCESSED_HTML_DETECTED",
                    },
                )
            normalized = re.sub(
                r"\s+", " ", unicodedata.normalize("NFKC", raw_text).strip().lower()
            )
            if normalized in seen_normalized:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/duplicate-options",
                        "title": "DUPLICATE_OPTIONS",
                        "status": 422,
                        "detail": f"Alternativa duplicada detectada: '{raw_text}'.",
                        "code": "DUPLICATE_OPTIONS",
                    },
                )
            seen_normalized.add(normalized)
            options_data.append({
                "text": raw_text,
                "is_correct": opt.is_correct,
                "misconception_explanation": opt.misconception_explanation,
            })

    # 4d. Validate bloom taxonomy if present
    bloom_val = request.bloom_taxonomy or request.suggested_bloom_level
    if bloom_val is not None:
        valid_blooms = {b.value for b in BloomTaxonomy}
        if bloom_val.lower() not in valid_blooms:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-bloom",
                    "title": "INVALID_BLOOM_TAXONOMY",
                    "status": 422,
                    "detail": f"Nivel de Bloom '{bloom_val}' no válido. Valores admitidos: {sorted(valid_blooms)}",
                    "code": "INVALID_BLOOM_TAXONOMY",
                },
            )
        bloom_val = bloom_val.lower()

    # 4e. Validate difficulty if present
    diff_val = request.difficulty if request.difficulty is not None else request.suggested_difficulty
    if diff_val is not None and not (0.0 <= diff_val <= 1.0):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/invalid-difficulty",
                "title": "INVALID_DIFFICULTY",
                "status": 422,
                "detail": "La dificultad debe ser un valor numérico entre 0.0 y 1.0.",
                "code": "INVALID_DIFFICULTY",
            },
        )

    # 4f. Validate Knowledge Component if present
    if request.knowledge_component_id and pool is not None:
        try:
            kcid = uuid.UUID(request.knowledge_component_id)
            async with pool.acquire() as conn:
                kc_exists = await conn.fetchval(
                    "SELECT 1 FROM knowledge_components WHERE id = $1::uuid AND tenant_id = $2::uuid AND is_active = true;",
                    kcid,
                    uuid.UUID(user.tenant_id),
                )
            if not kc_exists:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                        "title": "KNOWLEDGE_COMPONENT_NOT_FOUND",
                        "status": 404,
                        "detail": f"El Knowledge Component '{request.knowledge_component_id}' no existe en su institución.",
                        "code": "KNOWLEDGE_COMPONENT_NOT_FOUND",
                    },
                )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-uuid",
                    "title": "INVALID_KC_UUID",
                    "status": 422,
                    "detail": "El formato del Knowledge Component ID es inválido.",
                    "code": "INVALID_KC_UUID",
                },
            ) from e

    # 5. Persist update in draft repository with optimistic concurrency check
    try:
        updated_draft = await draft_repo.update_draft(
            draft_id=draft_id,
            tenant_id=user.tenant_id,
            reviewed_by=user.user_id,
            question_text=request.question_text.strip() if request.question_text else None,
            options=options_data,
            explanation=request.explanation.strip() if request.explanation else None,
            difficulty=diff_val,
            bloom_taxonomy=bloom_val,
            knowledge_component_id=request.knowledge_component_id,
            expected_updated_at=request.expected_updated_at,
        )
    except ConcurrencyConflictError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": "CONCURRENCY_CONFLICT",
                "status": 409,
                "detail": e.message_safe,
                "code": "CONCURRENCY_CONFLICT",
            },
        ) from e
    except InvalidJobStateTransitionError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": e.code,
                "status": 409,
                "detail": e.message_safe,
                "code": e.code,
            },
        ) from e

    return _map_draft_record_to_item(updated_draft)


@router.post(
    "/drafts/{draft_id}/approve",
    status_code=status.HTTP_200_OK,
    response_model=ApproveDraftResponse,
    summary="Aprobar individualmente un borrador de pregunta y publicarlo al banco canónico",
)
async def approve_question_draft(
    draft_id: str,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    draft_repo: Annotated[DraftRepositoryProtocol, Depends(get_draft_repository)],
    publication_service: Annotated[DraftPublicationService, Depends(get_publication_service)],
    request: ApproveDraftRequest | None = None,
) -> ApproveDraftResponse:
    """Publishes approved draft into questions and question_options within an atomic ACID transaction."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para aprobar borradores.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    # 1. Fetch draft to verify existence and tenant isolation
    draft = await draft_repo.get_draft_by_id(draft_id=draft_id, tenant_id=user.tenant_id)
    if not draft:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Borrador No Encontrado",
                "status": 404,
                "detail": f"El borrador de pregunta {draft_id} no existe en su institución.",
                "code": "DRAFT_NOT_FOUND",
            },
        )

    # 2. Verify parent job course authorization for teachers
    job = await job_repo.get_job(
        job_id=draft.generation_job_id,
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
    )
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Trabajo No Encontrado",
                "status": 404,
                "detail": "El trabajo asociado al borrador no fue encontrado o no está autorizado.",
                "code": "JOB_NOT_FOUND",
            },
        )

    # 3. Perform atomic ACID publication
    kc_id_to_assign = request.knowledge_component_id if request else None
    try:
        updated_draft, canonical_question_id = await publication_service.approve_draft(
            draft_id=draft_id,
            tenant_id=user.tenant_id,
            user_id=user.user_id,
            knowledge_component_id=kc_id_to_assign,
        )
    except ContentGenerationError as e:
        raise HTTPException(
            status_code=e.status_code,
            detail={
                "type": f"https://api.plataformamicro.edu.pe/errors/{e.code.lower().replace('_', '-')}",
                "title": e.code,
                "status": e.status_code,
                "detail": e.message_safe,
                "code": e.code,
                "details": e.details,
            },
        ) from e

    return ApproveDraftResponse(
        draft_id=updated_draft.id,
        approved_question_id=canonical_question_id,
        canonical_question_id=canonical_question_id,
        status="approved",
        message="Borrador aprobado y publicado exitosamente en el banco canónico.",
    )


@router.post(
    "/jobs/{job_id}/approve",
    status_code=status.HTTP_200_OK,
    response_model=BatchApproveDraftsResponse,
    summary="Aprobar y publicar transaccionalmente un lote de borradores al banco canónico",
)
async def batch_approve_drafts(
    job_id: str,
    request: BatchApproveDraftsRequest,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    publication_service: Annotated[DraftPublicationService, Depends(get_publication_service)],
) -> BatchApproveDraftsResponse:
    """Batch approve multiple drafts belonging to a job, returning canonical question IDs."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para aprobar borradores.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    job = await job_repo.get_job(
        job_id=job_id,
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
    )
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Trabajo No Encontrado",
                "status": 404,
                "detail": f"El trabajo {job_id} no existe en su institución.",
                "code": "JOB_NOT_FOUND",
            },
        )

    try:
        count, pub_ids = await publication_service.approve_drafts_batch(
            job_id=job_id,
            draft_ids=request.draft_ids,
            tenant_id=user.tenant_id,
            user_id=user.user_id,
            default_kc_id=request.default_knowledge_component_id,
        )
    except ContentGenerationError as e:
        raise HTTPException(
            status_code=e.status_code,
            detail={
                "type": f"https://api.plataformamicro.edu.pe/errors/{e.code.lower().replace('_', '-')}",
                "title": e.code,
                "status": e.status_code,
                "detail": e.message_safe,
                "code": e.code,
                "details": e.details,
            },
        ) from e

    return BatchApproveDraftsResponse(
        approved_count=count,
        published_question_ids=pub_ids,
    )


@router.post(
    "/drafts/{draft_id}/reject",
    status_code=status.HTTP_200_OK,
    response_model=QuestionDraftItem,
    summary="Rechazar un borrador de pregunta generado por IA",
)
async def reject_question_draft(
    draft_id: str,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    job_repo: Annotated[JobRepositoryProtocol, Depends(get_job_repository)],
    draft_repo: Annotated[DraftRepositoryProtocol, Depends(get_draft_repository)],
    request: RejectDraftRequest | None = None,
) -> QuestionDraftItem:
    """Discards a question draft, preventing its publication and retaining audit metadata."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para descartar borradores.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    draft = await draft_repo.get_draft_by_id(draft_id=draft_id, tenant_id=user.tenant_id)
    if not draft:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Borrador No Encontrado",
                "status": 404,
                "detail": f"El borrador de pregunta {draft_id} no existe en su institución.",
                "code": "DRAFT_NOT_FOUND",
            },
        )

    job = await job_repo.get_job(
        job_id=draft.generation_job_id,
        tenant_id=user.tenant_id,
        requesting_user_id=user.user_id,
        user_role=user.role,
        authorized_course_ids=user.authorized_course_ids,
    )
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Trabajo No Encontrado",
                "status": 404,
                "detail": "El trabajo asociado al borrador no fue encontrado o no está autorizado.",
                "code": "JOB_NOT_FOUND",
            },
        )

    try:
        rejected_draft = await draft_repo.reject_draft(
            draft_id=draft_id,
            tenant_id=user.tenant_id,
            reviewed_by=user.user_id,
            rejection_reason=request.get_reason() if request else None,
        )
    except InvalidJobStateTransitionError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/conflict",
                "title": e.code,
                "status": 409,
                "detail": e.message_safe,
                "code": e.code,
            },
        ) from e

    return _map_draft_record_to_item(rejected_draft)


@router.get(
    "/courses",
    status_code=status.HTTP_200_OK,
    response_model=list[CourseItem],
    summary="Listar cursos asignados al docente autenticado",
)
async def list_teacher_courses(
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
) -> list[CourseItem]:
    """Retrieve courses assigned to the teacher within the institutional tenant."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para consultar cursos docentes.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    if pool is None:
        # In-memory mock response for tests
        return [
            CourseItem(
                id="c0000000-0000-0000-0000-000000000001",
                code="CIEN-5SEC",
                name="Ciencias",
                description="Biología, química y ambiente para 5.° de secundaria",
                is_active=True,
            )
        ]

    try:
        tid = uuid.UUID(user.tenant_id)
        uid = uuid.UUID(user.user_id)
    except ValueError:
        return []

    auth_course_uuids: list[uuid.UUID] = []
    for c in user.authorized_course_ids:
        try:
            auth_course_uuids.append(uuid.UUID(str(c)))
        except ValueError:
            pass

    query = """
    SELECT DISTINCT c.id, c.code, c.name, c.description, c.is_active
    FROM courses c
    LEFT JOIN sections s ON s.course_id = c.id
    WHERE c.tenant_id = $1::uuid
      AND (
          $2::text IN ('admin', 'super_admin')
          OR s.teacher_id = $3::uuid
          OR c.id = ANY($4::uuid[])
      )
    ORDER BY c.name ASC;
    """
    async with pool.acquire() as conn:
        rows = await conn.fetch(query, tid, user.role, uid, auth_course_uuids)

    return [
        CourseItem(
            id=str(r["id"]),
            code=str(r["code"]),
            name=str(r["name"]),
            description=r["description"],
            is_active=bool(r["is_active"]),
        )
        for r in rows
    ]


@router.get(
    "/courses/{course_id}/knowledge-components",
    status_code=status.HTTP_200_OK,
    response_model=list[KnowledgeComponentItem],
    summary="Listar componentes de conocimiento disponibles para un curso",
)
async def list_course_knowledge_components(
    course_id: str,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
) -> list[KnowledgeComponentItem]:
    """Retrieve knowledge components associated with the units of a course."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para consultar componentes de conocimiento.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    if pool is None:
        if user.role == "teacher" and course_id not in user.authorized_course_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                    "title": "Curso No Asignado",
                    "status": 403,
                    "detail": "El docente no tiene asignado el curso solicitado.",
                    "code": "COURSE_NOT_ASSIGNED",
                },
            )
        return [
            KnowledgeComponentItem(
                id="f0000000-0000-0000-0000-000000000001",
                name="Fotosíntesis",
                description="Conversión de energía solar en energía química celular",
                unit_id="b0000000-0000-0000-0000-000000000002",
                unit_title="Nutrición y metabolismo",
                difficulty_prior=0.480,
            )
        ]

    try:
        cid = uuid.UUID(course_id)
        tid = uuid.UUID(user.tenant_id)
        uid = uuid.UUID(user.user_id)
    except ValueError:
        return []

    query = """
    SELECT kc.id, kc.name, kc.description, kc.difficulty_prior, u.id AS unit_id, u.title AS unit_title
    FROM knowledge_components kc
    JOIN units u ON u.id = kc.unit_id
    WHERE u.course_id = $1::uuid
      AND kc.tenant_id = $2::uuid
      AND kc.is_active = true
    ORDER BY u.order_index ASC, kc.name ASC;
    """
    async with pool.acquire() as conn:
        if user.role == "teacher" and not await _teacher_has_course_access(conn, user, uid, cid):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                    "title": "Curso No Asignado",
                    "status": 403,
                    "detail": "El docente no tiene asignado el curso solicitado.",
                    "code": "COURSE_NOT_ASSIGNED",
                },
            )
        rows = await conn.fetch(query, cid, tid)

    return [
        KnowledgeComponentItem(
            id=str(r["id"]),
            name=str(r["name"]),
            description=r["description"],
            unit_id=str(r["unit_id"]) if r["unit_id"] else None,
            unit_title=r["unit_title"],
            difficulty_prior=float(r["difficulty_prior"]) if r["difficulty_prior"] is not None else 0.500,
        )
        for r in rows
    ]


@router.get(
    "/questions",
    status_code=status.HTTP_200_OK,
    response_model=list[CanonicalQuestionItem],
    summary="Consultar preguntas canónicas publicadas en el banco institucional",
)
async def list_canonical_questions(
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
    course_id: str | None = Query(default=None, description="Filtrar por curso"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> list[CanonicalQuestionItem]:
    """Retrieve canonical published questions for teacher review and question bank management."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para consultar el banco de preguntas.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    if pool is None:
        if user.role == "teacher" and course_id and course_id not in user.authorized_course_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                    "title": "Curso No Asignado",
                    "status": 403,
                    "detail": "El docente no tiene asignado el curso solicitado.",
                    "code": "COURSE_NOT_ASSIGNED",
                },
            )
        return []

    try:
        tid = uuid.UUID(user.tenant_id)
        uid = uuid.UUID(user.user_id)
    except ValueError:
        return []

    conditions = ["q.tenant_id = $1::uuid", "q.is_active = true"]
    params: list[object] = [tid]
    idx = 2

    if course_id:
        try:
            cid = uuid.UUID(course_id)
        except ValueError:
            return []
        conditions.append(
            f"EXISTS (SELECT 1 FROM units u WHERE u.id = kc.unit_id AND u.course_id = ${idx}::uuid)"
        )
        params.append(cid)
        idx += 1
    elif user.role == "teacher":
        auth_uuids: list[uuid.UUID] = []
        for c in user.authorized_course_ids:
            try:
                auth_uuids.append(uuid.UUID(str(c)))
            except ValueError:
                pass
        conditions.append(
            f"""EXISTS (
                SELECT 1
                FROM units u
                WHERE u.id = kc.unit_id
                  AND (
                      u.course_id = ANY(${idx}::uuid[])
                      OR EXISTS (
                          SELECT 1 FROM sections s
                          WHERE s.course_id = u.course_id AND s.teacher_id = ${idx + 1}::uuid
                      )
                  )
            )"""
        )
        params.extend([auth_uuids, uid])
        idx += 2

    where_clause = " AND ".join(conditions)
    query = f"""
    SELECT q.id, q.tenant_id, q.knowledge_component_id, q.question_text,
           q.question_type, q.explanation, q.difficulty, q.is_active,
           q.created_by, q.created_at, q.source_draft_id,
           kc.name AS kc_name
    FROM questions q
    JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
    WHERE {where_clause}
    ORDER BY q.created_at DESC
    LIMIT ${idx} OFFSET ${idx + 1};
    """
    params.extend([limit, offset])

    async with pool.acquire() as conn:
        if (
            user.role == "teacher"
            and course_id
            and not await _teacher_has_course_access(conn, user, uid, uuid.UUID(course_id))
        ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                        "title": "Curso No Asignado",
                        "status": 403,
                        "detail": "El docente no tiene asignado el curso solicitado.",
                        "code": "COURSE_NOT_ASSIGNED",
                    },
                )
        q_rows = await conn.fetch(query, *params)
        if not q_rows:
            return []

        q_ids = [r["id"] for r in q_rows]
        opt_rows = await conn.fetch(
            """
            SELECT id, question_id, option_text, is_correct, order_index
            FROM question_options
            WHERE question_id = ANY($1::uuid[])
            ORDER BY order_index ASC;
            """,
            q_ids,
        )

    options_by_q: dict[str, list[CanonicalOptionItem]] = {}
    for opt in opt_rows:
        qid_str = str(opt["question_id"])
        if qid_str not in options_by_q:
            options_by_q[qid_str] = []
        options_by_q[qid_str].append(
            CanonicalOptionItem(
                id=str(opt["id"]),
                option_text=str(opt["option_text"]),
                is_correct=bool(opt["is_correct"]),
                order_index=int(opt["order_index"]),
            )
        )

    return [
        CanonicalQuestionItem(
            id=str(r["id"]),
            tenant_id=str(r["tenant_id"]),
            knowledge_component_id=str(r["knowledge_component_id"]),
            knowledge_component_name=r["kc_name"],
            question_text=str(r["question_text"]),
            question_type=str(r["question_type"]),
            explanation=str(r["explanation"]),
            difficulty=float(r["difficulty"]) if r["difficulty"] is not None else 0.500,
            is_active=bool(r["is_active"]),
            created_by=str(r["created_by"]),
            created_at=r["created_at"],
            source_draft_id=str(r["source_draft_id"]) if r["source_draft_id"] else None,
            options=options_by_q.get(str(r["id"]), []),
        )
        for r in q_rows
    ]


@router.post(
    "/upload-material",
    status_code=status.HTTP_200_OK,
    response_model=UploadMaterialResponse,
    summary="Cargar material curricular docente en almacenamiento privado",
)
async def upload_material(
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    storage_client: Annotated[StorageClientProtocol, Depends(get_storage_client)],
    file: Annotated[UploadFile | None, File()] = None,
    course_id: Annotated[str | None, Form()] = None,
    storage_path: Annotated[str | None, Form()] = None,
    original_filename: Annotated[str | None, Form()] = None,
    mime_type: Annotated[str | None, Form()] = None,
    file_size_bytes: Annotated[int | None, Form()] = None,
    file_checksum: Annotated[str | None, Form()] = None,
    storage_bucket: Annotated[str, Form()] = "teacher-materials",
) -> UploadMaterialResponse:
    """Validates and uploads a curriculum document (PDF/PPTX) into private storage,

    or accepts an already uploaded Supabase Storage reference (storage_path + metadata)
    to avoid large binary payloads traversing AWS Lambda.
    """
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para cargar materiales.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )

    if user.role == "teacher" and course_id and course_id not in user.authorized_course_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Curso No Asignado",
                "status": 403,
                "detail": "El docente no tiene asignado el curso solicitado.",
                "code": "COURSE_NOT_ASSIGNED",
            },
        )

    # Path A: Direct binary file upload through endpoint
    if file is not None:
        # AWS Lambda Function URL synchronous payload limit enforcement (6 MB)
        is_lambda = bool(
            os.getenv("AWS_LAMBDA_FUNCTION_NAME")
            or os.getenv("AWS_EXECUTION_ENV")
            or os.getenv("LAMBDA_TASK_ROOT")
            or not settings.ENABLE_CORS_MIDDLEWARE
        )
        max_read_bytes = (6 * 1024 * 1024 if is_lambda else MAX_FILE_SIZE_BYTES) + 1
        try:
            content = await file.read(max_read_bytes)
        finally:
            await file.close()
        file_size = len(content)
        if file_size == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-file",
                    "title": "INVALID_FILE_SIGNATURE",
                    "status": 400,
                    "detail": "El archivo recibido está vacío (0 bytes).",
                    "code": "INVALID_FILE_SIGNATURE",
                },
            )

        if is_lambda and file_size > 6 * 1024 * 1024:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/lambda-payload-limit",
                    "title": "LAMBDA_PAYLOAD_LIMIT_EXCEEDED",
                    "status": 413,
                    "detail": (
                        f"El archivo ({file_size} bytes) excede el límite de 6 MB soportado por AWS Lambda "
                        "en modo síncrono/buffered. Para documentos de hasta 30 MB, cárguelos directamente "
                        "al bucket privado de Supabase Storage ('teacher-materials') y envíe la referencia "
                        "'storage_path' al servicio."
                    ),
                    "code": "LAMBDA_PAYLOAD_LIMIT_EXCEEDED",
                },
            )

        if file_size > MAX_FILE_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/file-too-large",
                    "title": "FILE_TOO_LARGE",
                    "status": 413,
                    "detail": f"El archivo supera el límite de 30 MB (tamaño: {file_size} bytes).",
                    "code": "FILE_TOO_LARGE",
                },
            )

        # Determine MIME type
        filename = file.filename or "uploaded_document"
        detected_mime = file.content_type or ""
        if filename.lower().endswith(".pdf") or content.startswith(PDF_MAGIC_BYTES):
            detected_mime = "application/pdf"
        elif filename.lower().endswith(".pptx") or content.startswith(ZIP_MAGIC_BYTES):
            detected_mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        else:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/unsupported-media-type",
                    "title": "UNSUPPORTED_MIME_TYPE",
                    "status": 415,
                    "detail": "Solo se admiten documentos en formato PDF y presentaciones PPTX.",
                    "code": "UNSUPPORTED_MIME_TYPE",
                },
            )

        checksum = hashlib.sha256(content).hexdigest()
        clean_filename = re.sub(r"[^a-zA-Z0-9._-]", "_", filename)
        storage_folder = course_id if course_id else "general"
        computed_path = f"{user.tenant_id}/{storage_folder}/{clean_filename}"

        # If storage client is in-memory, store directly into simulated store
        if isinstance(storage_client, InMemoryStorageClient):
            storage_client.upload_file("teacher-materials", computed_path, content)

        return UploadMaterialResponse(
            storage_path=computed_path,
            storage_bucket="teacher-materials",
            original_filename=filename,
            mime_type=detected_mime,
            file_size_bytes=file_size,
            file_checksum=checksum,
        )

    # Path B: Direct Supabase Storage reference (file already uploaded to Supabase Storage by frontend)
    if storage_path is not None:
        if storage_bucket != "teacher-materials":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-storage",
                    "title": "Bucket No Permitido",
                    "status": 400,
                    "detail": "Los materiales docentes deben almacenarse en el bucket 'teacher-materials'.",
                    "code": "INVALID_STORAGE_BUCKET",
                },
            )

        try:
            validate_storage_authorization(
                storage_path=storage_path,
                tenant_id=user.tenant_id,
                storage_bucket=storage_bucket,
            )
        except ContentGenerationError as e:
            raise HTTPException(
                status_code=e.status_code,
                detail={
                    "type": f"https://api.plataformamicro.edu.pe/errors/{e.code.lower().replace('_', '-')}",
                    "title": e.code,
                    "status": e.status_code,
                    "detail": e.message_safe,
                    "code": e.code,
                },
            ) from e

        # Validate course scope if path targets a specific course folder
        effective_path_course = course_id
        if not effective_path_course:
            cleaned_path_segs = storage_path.strip().replace("\\", "/").strip("/").split("/")
            if len(cleaned_path_segs) >= 3 and cleaned_path_segs[1] != "general":
                effective_path_course = cleaned_path_segs[1]

        if (
            user.role == "teacher"
            and effective_path_course
            and effective_path_course not in user.authorized_course_ids
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                    "title": "Curso No Asignado",
                    "status": 403,
                    "detail": "El docente no tiene asignado el curso indicado en la ruta de almacenamiento.",
                    "code": "COURSE_NOT_ASSIGNED",
                },
            )

        allowed_mimes = (
            "application/pdf",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        )
        if not mime_type or mime_type not in allowed_mimes:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/unsupported-media-type",
                    "title": "Tipo de Medio No Soportado",
                    "status": 415,
                    "detail": "Solo se admiten documentos en formato PDF y presentaciones PPTX.",
                    "code": "UNSUPPORTED_MIME_TYPE",
                },
            )

        if not file_size_bytes or file_size_bytes <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-file",
                    "title": "Tamaño de Archivo Inválido",
                    "status": 400,
                    "detail": "El tamaño del archivo debe ser mayor a 0 bytes.",
                    "code": "INVALID_FILE_SIZE",
                },
            )

        if file_size_bytes > MAX_FILE_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/file-too-large",
                    "title": "FILE_TOO_LARGE",
                    "status": 413,
                    "detail": f"El archivo supera el límite de 30 MB (tamaño: {file_size_bytes} bytes).",
                    "code": "FILE_TOO_LARGE",
                },
            )

        if not file_checksum or len(file_checksum) < 32:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/invalid-file",
                    "title": "Checksum Requerido",
                    "status": 400,
                    "detail": "Se requiere un hash SHA-256 válido para el archivo cargado.",
                    "code": "INVALID_CHECKSUM",
                },
            )

        resolved_filename = original_filename or storage_path.split("/")[-1]
        return UploadMaterialResponse(
            storage_path=storage_path,
            storage_bucket=storage_bucket,
            original_filename=resolved_filename,
            mime_type=mime_type,
            file_size_bytes=file_size_bytes,
            file_checksum=file_checksum,
        )

    # Path C: Neither file nor storage_path provided
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail={
            "type": "https://api.plataformamicro.edu.pe/errors/invalid-file",
            "title": "MISSING_FILE_OR_STORAGE_PATH",
            "status": 400,
            "detail": "Debe proporcionar un archivo para carga directa o una referencia 'storage_path' válida en Supabase Storage.",
            "code": "MISSING_FILE_OR_STORAGE_PATH",
        },
    )


# ==============================================================================
# R4.3 Inline Generation & Manual Teacher Question Authoring Helpers & Routes
# ==============================================================================


def _require_teacher_or_admin(user: AuthenticatedUser) -> tuple[uuid.UUID, uuid.UUID]:
    """Validate teacher/admin role and return parsed (tenant_id, user_id) UUIDs."""
    if user.role not in ("teacher", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                "title": "Acceso Prohibido",
                "status": 403,
                "detail": f"El rol '{user.role}' no cuenta con permisos para gestionar preguntas docentes.",
                "code": "INSUFFICIENT_PERMISSIONS",
            },
        )
    try:
        return uuid.UUID(user.tenant_id), uuid.UUID(user.user_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/invalid-identifier",
                "title": "Identificador de Sesión Inválido",
                "status": 400,
                "detail": "Los identificadores de usuario o tenant no tienen formato UUID válido.",
                "code": "INVALID_USER_CONTEXT",
            },
        ) from exc


async def _teacher_has_course_access(
    conn: asyncpg.Connection,
    user: AuthenticatedUser,
    uid: uuid.UUID,
    cid: uuid.UUID,
) -> bool:
    """Return True when admin/super_admin or teacher assigned via claims or sections."""
    if user.role in ("admin", "super_admin"):
        return True
    if str(cid) in user.authorized_course_ids:
        return True
    row = await conn.fetchrow(
        """
        SELECT 1
        FROM sections
        WHERE course_id = $1::uuid AND teacher_id = $2::uuid
        LIMIT 1;
        """,
        cid,
        uid,
    )
    return row is not None


async def _resolve_authorized_kc(
    conn: asyncpg.Connection,
    user: AuthenticatedUser,
    tid: uuid.UUID,
    uid: uuid.UUID,
    kc_id_str: str,
    expected_course_id: str | None = None,
) -> tuple[uuid.UUID, str, uuid.UUID | None, uuid.UUID | None]:
    """Validate KC existence within tenant and verify teacher ownership of its course."""
    try:
        kcid = uuid.UUID(kc_id_str.strip())
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/validation-error",
                "title": "KC Inválido",
                "status": 422,
                "detail": "El identificador del Knowledge Component debe ser un UUID válido.",
                "code": "INVALID_KC_ID",
            },
        ) from exc

    expected_cid: uuid.UUID | None = None
    if expected_course_id:
        try:
            expected_cid = uuid.UUID(expected_course_id.strip())
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/validation-error",
                    "title": "Curso Inválido",
                    "status": 422,
                    "detail": "El identificador del curso debe ser un UUID válido.",
                    "code": "INVALID_COURSE_ID",
                },
            ) from exc

    kc_row = await conn.fetchrow(
        """
        SELECT kc.id, kc.name, kc.unit_id, u.course_id
        FROM knowledge_components kc
        LEFT JOIN units u ON u.id = kc.unit_id
        WHERE kc.id = $1::uuid
          AND kc.tenant_id = $2::uuid
          AND kc.is_active = true;
        """,
        kcid,
        tid,
    )
    if not kc_row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Knowledge Component No Encontrado",
                "status": 404,
                "detail": f"El Knowledge Component '{kc_id_str}' no existe o no pertenece a su institución.",
                "code": "KNOWLEDGE_COMPONENT_NOT_FOUND",
            },
        )

    course_uuid: uuid.UUID | None = kc_row["course_id"]
    if expected_cid is not None and course_uuid != expected_cid:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/validation-error",
                "title": "KC No Pertenece al Curso",
                "status": 422,
                "detail": "El componente de conocimiento seleccionado no pertenece al curso indicado.",
                "code": "KC_COURSE_MISMATCH",
            },
        )

    if user.role == "teacher" and (
        course_uuid is None or not await _teacher_has_course_access(conn, user, uid, course_uuid)
    ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                    "title": "Curso No Asignado",
                    "status": 403,
                    "detail": "El docente no tiene asignado el curso correspondiente a este Knowledge Component.",
                    "code": "COURSE_NOT_ASSIGNED",
                },
            )

    return kcid, str(kc_row["name"]), kc_row["unit_id"], course_uuid


def _raise_domain_http_error(exc: ContentGenerationError) -> HTTPException:
    """Convert ContentGenerationError domain exception into RFC 7807 HTTPException."""
    retry_after = getattr(exc, "retry_after_seconds", None)
    headers = {"Retry-After": str(retry_after)} if retry_after is not None else None
    return HTTPException(
        status_code=exc.status_code,
        detail={
            "type": f"https://api.plataformamicro.edu.pe/errors/{exc.code.lower().replace('_', '-')}",
            "title": exc.code,
            "status": exc.status_code,
            "detail": exc.message_safe,
            "code": exc.code,
        },
        headers=headers,
    )


def _validate_canonical_question_content(
    question_text: str,
    explanation: str,
    options_dicts: list[dict[str, Any]],
    difficulty: float,
) -> tuple[str, str, list[dict[str, Any]], float]:
    """Run canonical question approval rules and normalize cleaned fields."""
    try:
        _validate_draft_content_for_approval(
            question_text=question_text,
            explanation=explanation,
            options=options_dicts,
            difficulty=difficulty,
        )
    except ContentGenerationError as exc:
        raise _raise_domain_http_error(exc) from exc

    cleaned_options: list[dict[str, Any]] = []
    for opt in options_dicts:
        item = {
            "text": str(opt.get("text", "")).strip(),
            "is_correct": bool(opt.get("is_correct", False)),
        }
        if opt.get("misconception_explanation"):
            item["misconception_explanation"] = str(opt["misconception_explanation"]).strip()
        cleaned_options.append(item)

    return (
        question_text.strip(),
        explanation.strip(),
        cleaned_options,
        round(float(difficulty), 3),
    )


async def _fetch_canonical_question_item(
    conn: asyncpg.Connection,
    tid: uuid.UUID,
    qid: uuid.UUID,
) -> CanonicalQuestionItem:
    """Load a canonical question and its ordered options as CanonicalQuestionItem."""
    q_row = await conn.fetchrow(
        """
        SELECT q.id, q.tenant_id, q.knowledge_component_id, q.question_text,
               q.question_type, q.explanation, q.difficulty, q.is_active,
               q.created_by, q.created_at, q.source_draft_id,
               kc.name AS kc_name
        FROM questions q
        JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
        WHERE q.id = $1::uuid AND q.tenant_id = $2::uuid;
        """,
        qid,
        tid,
    )
    if not q_row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Pregunta No Encontrada",
                "status": 404,
                "detail": "La pregunta solicitada no existe o no pertenece a su institución.",
                "code": "QUESTION_NOT_FOUND",
            },
        )

    opt_rows = await conn.fetch(
        """
        SELECT id, question_id, option_text, is_correct, order_index
        FROM question_options
        WHERE question_id = $1::uuid
        ORDER BY order_index ASC;
        """,
        qid,
    )
    options = [
        CanonicalOptionItem(
            id=str(opt["id"]),
            option_text=str(opt["option_text"]),
            is_correct=bool(opt["is_correct"]),
            order_index=int(opt["order_index"]),
        )
        for opt in opt_rows
    ]
    return CanonicalQuestionItem(
        id=str(q_row["id"]),
        tenant_id=str(q_row["tenant_id"]),
        knowledge_component_id=str(q_row["knowledge_component_id"]),
        knowledge_component_name=str(q_row["kc_name"]) if q_row["kc_name"] else None,
        question_text=str(q_row["question_text"]),
        question_type=str(q_row["question_type"]),
        explanation=str(q_row["explanation"]),
        difficulty=float(q_row["difficulty"]) if q_row["difficulty"] is not None else 0.500,
        is_active=bool(q_row["is_active"]),
        created_by=str(q_row["created_by"]),
        created_at=q_row["created_at"],
        source_draft_id=str(q_row["source_draft_id"]) if q_row["source_draft_id"] else None,
        options=options,
    )


async def _execute_inline_generation(
    *,
    pool: asyncpg.Pool | None,
    user: AuthenticatedUser,
    generation_service: QuestionGenerationService,
    extraction: DocumentExtractionResult,
    knowledge_component_id: str,
    course_id: str | None,
    question_count: int,
    difficulty: float | None,
    instructions: str | None,
    checksum_source: bytes,
) -> InlineGenerationJobResponse:
    """Shared serverless workflow: authorize KC -> invoke LLM service -> persist job & drafts in DB."""
    tid, uid = _require_teacher_or_admin(user)
    if pool is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/service-unavailable",
                "title": "Base de Datos No Disponible",
                "status": 503,
                "detail": "La base de datos es obligatoria para registrar borradores de generación.",
                "code": "DATABASE_UNAVAILABLE",
            },
        )

    try:
        sanitized_instructions = validate_and_sanitize_teacher_instructions(instructions)
        inspect_document_for_prompt_injection(extraction.document.units)
    except ContentGenerationError as exc:
        raise _raise_domain_http_error(exc) from exc

    async with pool.acquire() as conn:
        kcid, kc_name, unit_id, resolved_course_id = await _resolve_authorized_kc(
            conn=conn,
            user=user,
            tid=tid,
            uid=uid,
            kc_id_str=knowledge_component_id,
            expected_course_id=course_id,
        )

        # Dual-layer anti-abuse quota guard (burst per-minute + DB sliding window)
        try:
            await enforce_generation_rate_limit(
                conn=conn,
                tenant_id=str(tid),
                user_id=str(uid),
            )
        except ContentGenerationError as exc:
            raise _raise_domain_http_error(exc) from exc

        job_id = uuid.uuid4()
        context = GenerationContext(
            job_id=str(job_id),
            tenant_id=str(tid),
            course_id=str(resolved_course_id) if resolved_course_id else None,
            unit_id=str(unit_id) if unit_id else None,
            target_num_questions=question_count,
            language="es",
            prompt_version=PROMPT_VERSION,
            original_filename=extraction.filename_sanitized,
            document_type=extraction.document.document_type.value,
            knowledge_component_id=str(kcid),
            knowledge_component_name=kc_name,
            target_difficulty=difficulty,
            teacher_instructions=sanitized_instructions,
        )

        try:
            selected_provider = generation_service._provider or get_llm_provider()
            generated_drafts: list[GeneratedQuestionDraft] = await generation_service.generate_and_validate(
                document=extraction.document,
                context=context,
                provider=selected_provider,
            )
        except ContentGenerationError as exc:
            logger.warning(
                "Inline question generation domain error: code=%s status=%s job_id=%s",
                exc.code,
                exc.status_code,
                job_id,
            )
            raise _raise_domain_http_error(exc) from exc
        except Exception as exc:
            logger.error(
                "Unexpected inline question generation failure: error_type=%s job_id=%s",
                type(exc).__name__,
                job_id,
            )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/generation-provider-error",
                    "title": "GENERATION_PROVIDER_ERROR",
                    "status": 502,
                    "detail": (
                        "No se pudo completar la generación automática por un error inesperado del proveedor IA."
                    ),
                    "code": "GENERATION_PROVIDER_ERROR",
                },
            ) from exc

        storage_path = f"{tid}/{uid}/inline/{job_id}/{extraction.filename_sanitized}"
        file_checksum = hashlib.sha256(checksum_source).hexdigest()
        provider_name = (
            getattr(selected_provider, "provider_name", None)
            or os.getenv("LLM_PROVIDER")
            or settings.LLM_PROVIDER
            or "mock"
        )
        model_id = (
            getattr(selected_provider, "model_id", None)
            or os.getenv("LLM_MODEL_ID")
            or settings.LLM_MODEL_ID
            or (
                "gpt-4o-mini"
                if provider_name == "openai"
                else "gemini-3.5-flash-lite"
                if provider_name == "gemini"
                else "mock-generator-v1"
            )
        )

        async with conn.transaction():
            job_row = await conn.fetchrow(
                """
                INSERT INTO content_generation_jobs (
                    id, tenant_id, course_id, unit_id, created_by,
                    storage_bucket, storage_path, original_filename,
                    mime_type, file_size_bytes, file_checksum,
                    status, provider, model_id, prompt_version,
                    attempt_count, max_attempts,
                    started_at, completed_at, updated_at
                ) VALUES (
                    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
                    'teacher-materials', $6, $7,
                    $8, $9, $10,
                    'review_required'::generation_job_status_enum, $11, $12, $13,
                    1, 1,
                    now(), now(), now()
                )
                RETURNING *;
                """,
                job_id,
                tid,
                resolved_course_id,
                unit_id,
                uid,
                storage_path,
                extraction.filename_sanitized,
                extraction.mime_type,
                max(extraction.file_size_bytes, 1),
                file_checksum,
                str(provider_name),
                str(model_id),
                PROMPT_VERSION,
            )

            seen_hashes: set[str] = set()
            draft_items: list[QuestionDraftItem] = []
            for item in generated_drafts:
                options_payload = [opt.model_dump(exclude_none=True) for opt in item.options]
                refs_payload = [ref.model_dump() for ref in item.source_references]
                ch = compute_draft_content_hash(
                    item.question_text,
                    item.suggested_kc_name,
                    options_payload,
                )
                if ch in seen_hashes:
                    continue
                seen_hashes.add(ch)

                draft_id = uuid.uuid4()
                draft_row = await conn.fetchrow(
                    """
                    INSERT INTO question_drafts (
                        id, tenant_id, generation_job_id, knowledge_component_id,
                        suggested_kc_name, question_text, explanation,
                        options, suggested_difficulty, suggested_bloom_level,
                        source_references, status, content_hash
                    ) VALUES (
                        $1::uuid, $2::uuid, $3::uuid, $4::uuid,
                        $5, $6, $7,
                        $8::jsonb, $9, $10,
                        $11::jsonb, 'draft'::draft_status_enum, $12
                    )
                    RETURNING *;
                    """,
                    draft_id,
                    tid,
                    job_id,
                    kcid,
                    kc_name,
                    item.question_text,
                    item.explanation,
                    json.dumps(options_payload),
                    item.numeric_difficulty,
                    item.bloom_taxonomy.value,
                    json.dumps(refs_payload),
                    ch,
                )
                if draft_row is not None:
                    draft_items.append(_map_draft_record_to_item(_row_to_draft(draft_row)))

    if not job_row:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/database-error",
                "title": "Error de Persistencia",
                "status": 500,
                "detail": "No se pudo registrar el trabajo de generación en la base de datos.",
                "code": "DATABASE_INSERT_FAILED",
            },
        )

    job_resp = _map_job_record_to_response(_row_to_job(job_row), drafts_count=len(draft_items))
    summary = InlineExtractionSummary(
        source_type=extraction.source_type,
        filename_sanitized=extraction.filename_sanitized,
        pages_or_slides_total=extraction.pages_or_slides_total,
        pages_or_slides_processed=extraction.pages_or_slides_processed,
        extracted_chars=extraction.extracted_chars,
        was_truncated=extraction.was_truncated,
    )
    truncation_note = (
        f" (se procesaron las primeras {extraction.pages_or_slides_processed} de {extraction.pages_or_slides_total} secciones)"
        if extraction.was_truncated
        else ""
    )
    return InlineGenerationJobResponse(
        job=job_resp,
        extraction=summary,
        drafts=draft_items,
        message=f"Se generaron {len(draft_items)} borradores en cuarentena listos para revisión{truncation_note}.",
    )


@router.post(
    "/jobs/from-file",
    status_code=status.HTTP_201_CREATED,
    response_model=InlineGenerationJobResponse,
    summary="Extraer texto en memoria desde PDF/PPTX y generar borradores IA en línea",
)
async def create_generation_job_from_file(
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
    generation_service: Annotated[QuestionGenerationService, Depends(get_question_generation_service)],
    file: Annotated[UploadFile, File(description="Archivo PDF o PPTX (máximo 10 MB)")],
    knowledge_component_id: Annotated[str, Form(min_length=1)],
    course_id: Annotated[str | None, Form()] = None,
    question_count: Annotated[int, Form(ge=1, le=10)] = 5,
    difficulty: Annotated[float | None, Form(ge=0.0, le=1.0)] = None,
    instructions: Annotated[str | None, Form(max_length=1000)] = None,
) -> InlineGenerationJobResponse:
    """Process an uploaded PDF/PPTX strictly in memory, discard binary bytes, and persist AI drafts."""
    _require_teacher_or_admin(user)

    # Fail fast before burning PDF/PPTX CPU on prompt-injection or burst-flood requests
    try:
        sanitized_instructions = validate_and_sanitize_teacher_instructions(instructions)
        burst_rate_limiter.check_burst(user.tenant_id, user.user_id, record=False)
    except ContentGenerationError as exc:
        await file.close()
        raise _raise_domain_http_error(exc) from exc

    raw_bytes = await file.read(MAX_INLINE_UPLOAD_BYTES + 1)
    await file.close()
    if len(raw_bytes) > MAX_INLINE_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/file-too-large",
                "title": "FILE_TOO_LARGE",
                "status": 413,
                "detail": "El archivo supera el límite de 10 MB permitido para procesamiento en línea.",
                "code": "FILE_TOO_LARGE",
            },
        )

    checksum_bytes = hashlib.sha256(raw_bytes).digest()
    try:
        extraction = extract_document_from_bytes(
            file_bytes=raw_bytes,
            filename=file.filename,
        )
    except ContentGenerationError as exc:
        raise _raise_domain_http_error(exc) from exc
    finally:
        del raw_bytes

    return await _execute_inline_generation(
        pool=pool,
        user=user,
        generation_service=generation_service,
        extraction=extraction,
        knowledge_component_id=knowledge_component_id,
        course_id=course_id,
        question_count=question_count,
        difficulty=difficulty,
        instructions=sanitized_instructions,
        checksum_source=checksum_bytes,
    )


@router.post(
    "/jobs/from-text",
    status_code=status.HTTP_201_CREATED,
    response_model=InlineGenerationJobResponse,
    summary="Generar borradores IA en línea a partir de texto curricular pegado por el docente",
)
async def create_generation_job_from_text(
    request: TextGenerationRequest,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
    generation_service: Annotated[QuestionGenerationService, Depends(get_question_generation_service)],
) -> InlineGenerationJobResponse:
    """Generate AI question drafts directly from teacher-provided curriculum text."""
    _require_teacher_or_admin(user)
    try:
        sanitized_instructions = validate_and_sanitize_teacher_instructions(request.instructions)
        burst_rate_limiter.check_burst(user.tenant_id, user.user_id, record=False)
        extraction = extract_document_from_text(request.source_text)
    except ContentGenerationError as exc:
        raise _raise_domain_http_error(exc) from exc

    return await _execute_inline_generation(
        pool=pool,
        user=user,
        generation_service=generation_service,
        extraction=extraction,
        knowledge_component_id=request.knowledge_component_id,
        course_id=request.course_id,
        question_count=request.question_count,
        difficulty=request.difficulty,
        instructions=sanitized_instructions,
        checksum_source=request.source_text.encode("utf-8"),
    )


@router.post(
    "/questions",
    status_code=status.HTTP_201_CREATED,
    response_model=CanonicalQuestionItem,
    summary="Crear manualmente una pregunta canónica en el banco del curso",
)
async def create_manual_question(
    request: ManualQuestionCreateRequest,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
) -> CanonicalQuestionItem:
    """Allow an authorized teacher to author and publish a canonical question directly."""
    tid, uid = _require_teacher_or_admin(user)
    if pool is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/service-unavailable",
                "title": "Base de Datos No Disponible",
                "status": 503,
                "detail": "La base de datos es obligatoria para crear preguntas manuales.",
                "code": "DATABASE_UNAVAILABLE",
            },
        )

    clean_text, clean_expl, clean_options, clean_diff = _validate_canonical_question_content(
        question_text=request.question_text,
        explanation=request.explanation,
        options_dicts=[opt.model_dump() for opt in request.options],
        difficulty=request.difficulty,
    )

    async with pool.acquire() as conn, conn.transaction():
        kcid, _kc_name, _unit_id, _course_id = await _resolve_authorized_kc(
            conn=conn,
            user=user,
            tid=tid,
            uid=uid,
            kc_id_str=request.knowledge_component_id,
        )

        question_id = uuid.uuid4()
        await conn.execute(
            """
            INSERT INTO questions (
                id, tenant_id, knowledge_component_id, question_text,
                question_type, explanation, difficulty, is_active,
                created_by, source_draft_id
            ) VALUES (
                $1::uuid, $2::uuid, $3::uuid, $4,
                $5, $6, $7, true,
                $8::uuid, NULL
            );
            """,
            question_id,
            tid,
            kcid,
            clean_text,
            request.question_type,
            clean_expl,
            clean_diff,
            uid,
        )

        for order_idx, opt in enumerate(clean_options, start=1):
            await conn.execute(
                """
                INSERT INTO question_options (
                    id, question_id, option_text, is_correct, order_index
                ) VALUES (
                    $1::uuid, $2::uuid, $3, $4, $5
                );
                """,
                uuid.uuid4(),
                question_id,
                opt["text"],
                opt["is_correct"],
                order_idx,
            )

        return await _fetch_canonical_question_item(conn, tid, question_id)


@router.patch(
    "/questions/{question_id}",
    status_code=status.HTTP_200_OK,
    response_model=CanonicalQuestionItem,
    summary="Editar una pregunta canónica existente del banco docente",
)
async def update_canonical_question(
    question_id: str,
    request: ManualQuestionUpdateRequest,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    pool: Annotated[asyncpg.Pool | None, Depends(get_database_pool)],
) -> CanonicalQuestionItem:
    """Allow an authorized teacher to update text, options, explanation, KC, or difficulty of a canonical question."""
    tid, uid = _require_teacher_or_admin(user)
    if pool is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/service-unavailable",
                "title": "Base de Datos No Disponible",
                "status": 503,
                "detail": "La base de datos es obligatoria para actualizar preguntas.",
                "code": "DATABASE_UNAVAILABLE",
            },
        )

    try:
        qid = uuid.UUID(question_id.strip())
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                "title": "Pregunta No Encontrada",
                "status": 404,
                "detail": "Identificador de pregunta inválido.",
                "code": "QUESTION_NOT_FOUND",
            },
        ) from exc

    async with pool.acquire() as conn, conn.transaction():
        existing_row = await conn.fetchrow(
            """
            SELECT q.id, q.knowledge_component_id, q.question_text,
                   q.explanation, q.difficulty, q.is_active,
                   u.course_id
            FROM questions q
            JOIN knowledge_components kc ON kc.id = q.knowledge_component_id
            LEFT JOIN units u ON u.id = kc.unit_id
            WHERE q.id = $1::uuid AND q.tenant_id = $2::uuid
            FOR UPDATE OF q;
            """,
            qid,
            tid,
        )
        if not existing_row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "type": "https://api.plataformamicro.edu.pe/errors/not-found",
                    "title": "Pregunta No Encontrada",
                    "status": 404,
                    "detail": "La pregunta solicitada no existe o no pertenece a su institución.",
                    "code": "QUESTION_NOT_FOUND",
                },
            )

        existing_course_id: uuid.UUID | None = existing_row["course_id"]
        if user.role == "teacher" and (
            existing_course_id is None
            or not await _teacher_has_course_access(conn, user, uid, existing_course_id)
        ):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "type": "https://api.plataformamicro.edu.pe/errors/forbidden",
                        "title": "Curso No Asignado",
                        "status": 403,
                        "detail": "El docente no tiene permisos sobre el curso propietario de esta pregunta.",
                        "code": "COURSE_NOT_ASSIGNED",
                    },
                )

        target_kcid: uuid.UUID = existing_row["knowledge_component_id"]
        if request.knowledge_component_id is not None:
            target_kcid, _kc_name, _unit_id, _course_id = await _resolve_authorized_kc(
                conn=conn,
                user=user,
                tid=tid,
                uid=uid,
                kc_id_str=request.knowledge_component_id,
            )

        existing_opt_rows = await conn.fetch(
            """
            SELECT option_text, is_correct
            FROM question_options
            WHERE question_id = $1::uuid
            ORDER BY order_index ASC;
            """,
            qid,
        )
        merged_options = (
            [opt.model_dump() for opt in request.options]
            if request.options is not None
            else [
                {"text": str(r["option_text"]), "is_correct": bool(r["is_correct"])}
                for r in existing_opt_rows
            ]
        )
        merged_text = (
            request.question_text
            if request.question_text is not None
            else str(existing_row["question_text"])
        )
        merged_expl = (
            request.explanation
            if request.explanation is not None
            else str(existing_row["explanation"])
        )
        merged_diff = (
            request.difficulty
            if request.difficulty is not None
            else (float(existing_row["difficulty"]) if existing_row["difficulty"] is not None else 0.500)
        )
        merged_active = (
            request.is_active if request.is_active is not None else bool(existing_row["is_active"])
        )

        clean_text, clean_expl, clean_options, clean_diff = _validate_canonical_question_content(
            question_text=merged_text,
            explanation=merged_expl,
            options_dicts=merged_options,
            difficulty=merged_diff,
        )

        await conn.execute(
            """
            UPDATE questions
            SET knowledge_component_id = $3::uuid,
                question_text = $4,
                explanation = $5,
                difficulty = $6,
                is_active = $7
            WHERE id = $1::uuid AND tenant_id = $2::uuid;
            """,
            qid,
            tid,
            target_kcid,
            clean_text,
            clean_expl,
            clean_diff,
            merged_active,
        )

        if request.options is not None:
            await conn.execute(
                "DELETE FROM question_options WHERE question_id = $1::uuid;",
                qid,
            )
            for order_idx, opt in enumerate(clean_options, start=1):
                await conn.execute(
                    """
                    INSERT INTO question_options (
                        id, question_id, option_text, is_correct, order_index
                    ) VALUES (
                        $1::uuid, $2::uuid, $3, $4, $5
                    );
                    """,
                    uuid.uuid4(),
                    qid,
                    opt["text"],
                    opt["is_correct"],
                    order_idx,
                )

        return await _fetch_canonical_question_item(conn, tid, qid)
