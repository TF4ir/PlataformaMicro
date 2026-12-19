"""Pydantic v2 schemas for Activities and Teacher Questionnaire Management (Milestone M4)."""

from datetime import datetime
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ActivityStatus(str, Enum):
    """Lifecycle status of an evaluation activity."""

    DRAFT = "draft"
    PUBLISHED = "published"
    CLOSED = "closed"


class ActivityType(str, Enum):
    """Pedagogical classification of an activity."""

    DIAGNOSTIC = "diagnostic"
    PRACTICE = "practice"
    IMMEDIATE_ASSESSMENT = "immediate_assessment"
    DELAYED_ASSESSMENT = "delayed_assessment"
    FORMATIVE = "formative"
    SUMMATIVE = "summative"
    REMEDIATION = "remediation"
    RETENTION_CHECK = "retention_check"
    RELEARNING = "relearning"


class StudyConditionEnum(str, Enum):
    """Quasi-experimental study arm assigned to a section."""

    EXPERIMENTAL = "experimental"
    CONTROL_NO_PLATFORM = "control_no_platform"
    CONTROL_STATIC = "control_static"


class KCRelationshipTypeEnum(str, Enum):
    """Semantic relationship between two Knowledge Components (Table 1 VI)."""

    PREREQUISITE = "prerequisite"
    RELATED = "related"
    COREQUISITE = "corequisite"
    PART_OF = "part_of"


class FeedbackPolicy(str, Enum):
    """Timing policy for revealing answer feedback and explanations."""

    IMMEDIATE_WITH_EXPLANATION = "immediate_with_explanation"
    UPON_COMPLETION = "upon_completion"
    AFTER_DEADLINE = "after_deadline"


class AttemptStatus(str, Enum):
    """Status of a student attempt on an activity."""

    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    ABANDONED = "abandoned"


class QuestionOptionDetail(BaseModel):
    """Option for questions in teacher review context."""

    id: UUID
    option_text: str
    is_correct: bool
    order_index: int

    model_config = ConfigDict(from_attributes=True)


class QuestionOptionPublic(BaseModel):
    """Sanitized option for student evaluation without revealing is_correct."""

    id: UUID
    option_text: str
    order_index: int

    model_config = ConfigDict(from_attributes=True)


class ActivitySectionDetail(BaseModel):
    """Section assigned to an activity."""

    section_id: UUID
    section_name: str

    model_config = ConfigDict(from_attributes=True)


class ActivityQuestionDetail(BaseModel):
    """Question associated with an activity for teacher inspection."""

    question_id: UUID
    question_text: str
    question_type: str
    knowledge_component_id: UUID
    knowledge_component_name: str
    difficulty: float
    order_index: int
    options: list[QuestionOptionDetail] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class ActivityCreateRequest(BaseModel):
    """Payload to create a new activity in draft status."""

    title: str = Field(..., min_length=3, max_length=200, description="Título de la actividad")
    description: str | None = Field(default=None, max_length=2000, description="Instrucciones o descripción")
    course_id: UUID = Field(..., description="UUID del curso al que pertenece")
    section_ids: list[UUID] = Field(..., min_length=1, description="Secciones destinatarias autorizadas")
    question_ids: list[UUID] = Field(..., min_length=1, description="Preguntas del banco institucional ordenadas")
    activity_type: ActivityType = Field(default=ActivityType.FORMATIVE, description="Tipo pedagógico")
    feedback_policy: FeedbackPolicy = Field(
        default=FeedbackPolicy.IMMEDIATE_WITH_EXPLANATION,
        description="Política de retroalimentación",
    )
    max_attempts: int = Field(default=1, ge=1, le=20, description="Número máximo de intentos permitidos")
    time_limit_minutes: int | None = Field(default=None, ge=1, le=180, description="Límite de tiempo en minutos")
    available_from: datetime | None = Field(default=None, description="Inicio del periodo de disponibilidad")
    available_until: datetime | None = Field(default=None, description="Fin del periodo de disponibilidad")
    mastery_criterion_percent: float | None = Field(
        default=None,
        gt=0.0,
        le=100.0,
        description="Criterio de logro (%) para actividades de reaprendizaje (HE3, ej. 80.0)",
    )

    @model_validator(mode="after")
    def _validate_availability_window(self) -> "ActivityCreateRequest":
        if (
            self.available_from is not None
            and self.available_until is not None
            and self.available_until <= self.available_from
        ):
            raise ValueError("available_until must be strictly later than available_from.")
        return self


class ActivityUpdateRequest(BaseModel):
    """Payload to modify a draft activity."""

    title: str | None = Field(default=None, min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    section_ids: list[UUID] | None = Field(default=None, min_length=1)
    question_ids: list[UUID] | None = Field(default=None, min_length=1)
    activity_type: ActivityType | None = None
    feedback_policy: FeedbackPolicy | None = None
    max_attempts: int | None = Field(default=None, ge=1, le=20)
    time_limit_minutes: int | None = Field(default=None, ge=1, le=180)
    available_from: datetime | None = None
    available_until: datetime | None = None
    mastery_criterion_percent: float | None = Field(default=None, gt=0.0, le=100.0)

    @model_validator(mode="after")
    def _validate_availability_window(self) -> "ActivityUpdateRequest":
        if (
            self.available_from is not None
            and self.available_until is not None
            and self.available_until <= self.available_from
        ):
            raise ValueError("available_until must be strictly later than available_from.")
        return self


class ActivityListItem(BaseModel):
    """Summary item for teacher activity lists."""

    id: UUID
    tenant_id: UUID
    course_id: UUID
    course_name: str
    title: str
    description: str | None
    activity_type: ActivityType
    status: ActivityStatus
    feedback_policy: FeedbackPolicy
    max_attempts: int
    time_limit_minutes: int | None
    available_from: datetime | None
    available_until: datetime | None
    mastery_criterion_percent: float | None = None
    published_at: datetime | None
    created_by: UUID | None
    created_at: datetime
    updated_at: datetime
    questions_count: int
    sections_count: int
    attempts_count: int = 0
    sections: list[ActivitySectionDetail] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class ActivityDetailResponse(ActivityListItem):
    """Full detail of an activity including its questions."""

    questions: list[ActivityQuestionDetail] = Field(default_factory=list)


class SectionResultMetric(BaseModel):
    """Performance metric per section in an activity."""

    section_id: UUID
    section_name: str
    enrolled_count: int
    participating_students: int
    completed_attempts: int
    average_score: float
    sample_size_students: int = 0
    sample_size_events: int = 0
    period_start: datetime | None = None
    period_end: datetime | None = None
    low_sample_warning: bool = True


class QuestionResultMetric(BaseModel):
    """Aggregated correctness metric per question."""

    question_id: UUID
    question_text: str
    knowledge_component_id: UUID
    knowledge_component_name: str
    total_answers: int
    correct_answers: int
    accuracy_rate: float
    error_rate: float | None = None
    order_index: int
    sample_size_students: int = 0
    sample_size_events: int = 0
    period_start: datetime | None = None
    period_end: datetime | None = None
    low_sample_warning: bool = True


class KCResultMetric(BaseModel):
    """Aggregated mastery rate per Knowledge Component."""

    knowledge_component_id: UUID
    knowledge_component_name: str
    total_answers: int
    correct_answers: int
    mastery_rate: float
    sample_size_students: int = 0
    sample_size_events: int = 0
    period_start: datetime | None = None
    period_end: datetime | None = None
    low_sample_warning: bool = True


class StudentAttemptSummary(BaseModel):
    """Summary of a specific student attempt for teacher reports."""

    attempt_id: UUID
    student_id: UUID
    student_name: str
    student_code: str | None
    section_name: str
    attempt_number: int
    status: AttemptStatus
    score: float | None
    started_at: datetime
    completed_at: datetime | None
    total_questions: int
    correct_answers: int


class ActivityResultsResponse(BaseModel):
    """Comprehensive analytical report for an activity (Teacher view)."""

    activity_id: UUID
    activity_title: str
    activity_type: ActivityType = ActivityType.FORMATIVE
    course_id: UUID
    course_name: str
    total_enrolled: int
    total_attempts: int
    completed_attempts: int
    participation_rate: float
    average_score: float
    sample_size_students: int = 0
    sample_size_events: int = 0
    period_start: datetime | None = None
    period_end: datetime | None = None
    low_sample_warning: bool = True
    sections_breakdown: list[SectionResultMetric]
    questions_breakdown: list[QuestionResultMetric]
    kc_breakdown: list[KCResultMetric]
    student_attempts: list[StudentAttemptSummary]


class CourseSectionItem(BaseModel):
    """Section of a course available for assigning activities."""

    id: UUID
    course_id: UUID
    name: str
    teacher_id: UUID
    study_condition: StudyConditionEnum = StudyConditionEnum.EXPERIMENTAL
    pilot_start_at: datetime | None = None
    quarantine_start_at: datetime | None = None
    quarantine_end_at: datetime | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SectionStudyConfigUpdateRequest(BaseModel):
    """Payload to configure quasi-experimental study arm and quarantine window on a section."""

    study_condition: StudyConditionEnum | None = None
    pilot_start_at: datetime | None = None
    quarantine_start_at: datetime | None = None
    quarantine_end_at: datetime | None = None

    @model_validator(mode="after")
    def _validate_quarantine_window(self) -> "SectionStudyConfigUpdateRequest":
        if (
            self.quarantine_start_at is not None
            and self.quarantine_end_at is not None
            and self.quarantine_end_at <= self.quarantine_start_at
        ):
            raise ValueError("quarantine_end_at must be strictly later than quarantine_start_at.")
        return self


class KCRelationshipCreateRequest(BaseModel):
    """Payload to register a semantic relationship between two Knowledge Components."""

    source_kc_id: UUID
    target_kc_id: UUID
    relationship_type: KCRelationshipTypeEnum = KCRelationshipTypeEnum.PREREQUISITE
    strength: float = Field(default=1.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _validate_distinct_nodes(self) -> "KCRelationshipCreateRequest":
        if self.source_kc_id == self.target_kc_id:
            raise ValueError("source_kc_id and target_kc_id must be distinct Knowledge Components.")
        return self


class KCRelationshipItem(BaseModel):
    """Semantic relationship record between two Knowledge Components."""

    id: UUID
    tenant_id: UUID
    source_kc_id: UUID
    source_kc_name: str
    target_kc_id: UUID
    target_kc_name: str
    relationship_type: KCRelationshipTypeEnum
    strength: float
    created_by: UUID | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

