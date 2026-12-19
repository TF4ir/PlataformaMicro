"""Pydantic v2 schemas for Student Learning Flow, Attempts, and Answer Events (Milestone M4)."""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.activities import (
    ActivityType,
    AttemptStatus,
    FeedbackPolicy,
    QuestionOptionPublic,
    StudyConditionEnum,
)
from app.schemas.adaptation import (
    ColdStartContext,
    LearningOriginEnum,
    PlanStateEnum,
    RecommendationItemResponse,
)


class StudentActivityListItem(BaseModel):
    """Activity entry displayed in student's assigned activities list."""

    activity_id: UUID
    title: str
    description: str | None
    course_id: UUID
    course_name: str
    section_id: UUID
    section_name: str
    activity_type: ActivityType
    feedback_policy: FeedbackPolicy
    max_attempts: int
    time_limit_minutes: int | None
    available_from: datetime | None
    available_until: datetime | None
    mastery_criterion_percent: float | None = None
    published_at: datetime | None
    attempts_count: int
    can_attempt: bool
    latest_attempt_id: UUID | None = None
    latest_attempt_status: AttemptStatus | None = None
    latest_score: float | None = None

    model_config = ConfigDict(from_attributes=True)


class StudentQuestionItem(BaseModel):
    """Sanitized question for student assessment without leaking answers or private explanations."""

    id: UUID
    question_text: str
    question_type: str
    order_index: int
    options: list[QuestionOptionPublic]

    model_config = ConfigDict(from_attributes=True)


class StudentActivityDetail(BaseModel):
    """Full activity representation for a student about to take or currently taking a quiz."""

    activity_id: UUID
    title: str
    description: str | None
    course_id: UUID
    course_name: str
    activity_type: ActivityType
    feedback_policy: FeedbackPolicy
    time_limit_minutes: int | None
    max_attempts: int
    available_from: datetime | None = None
    available_until: datetime | None = None
    mastery_criterion_percent: float | None = None
    questions: list[StudentQuestionItem]
    active_attempt_id: UUID | None = None


class StartAttemptRequest(BaseModel):
    """Optional payload to start an attempt with an idempotency key and provenance origin."""

    idempotency_key: UUID | None = Field(default=None, description="UUID de idempotencia para creación de intento")
    origin: LearningOriginEnum | None = Field(default=None, description="Origen de navegación del intento")
    recommendation_id: UUID | None = Field(default=None, description="UUID de recomendación si el origen es recommendation")


class StartAttemptResponse(BaseModel):
    """Response returned upon starting a quiz attempt."""

    attempt_id: UUID
    activity_id: UUID
    attempt_number: int
    status: AttemptStatus
    started_at: datetime
    questions: list[StudentQuestionItem]
    origin: LearningOriginEnum | None = None
    recommendation_id: UUID | None = None


class SubmitAnswerRequest(BaseModel):
    """Payload to submit an individual answer during an attempt."""

    question_id: UUID = Field(..., description="UUID de la pregunta respondida")
    selected_option_id: UUID = Field(..., description="UUID de la opción seleccionada")
    response_time_seconds: float = Field(
        ...,
        gt=0.0,
        le=3600.0,
        description="Tiempo de respuesta en segundos (mayor a 0)",
    )
    idempotency_key: UUID | None = Field(
        default=None,
        description="Clave de idempotencia del evento de respuesta",
    )


class AnswerFeedback(BaseModel):
    """Feedback returned to the student if policy permits immediate explanation."""

    title: str
    explanation: str | None = None


class SubmitAnswerResponse(BaseModel):
    """Response from registering an answer in answer_events."""

    event_id: UUID
    attempt_id: UUID
    question_id: UUID
    is_correct: bool | None = None
    feedback: AnswerFeedback | None = None
    attempt_completed: bool = False
    next_question_index: int | None = None
    current_score: float | None = None


class AttemptEvaluationSummary(BaseModel):
    """Calificación y métricas observadas del intento completado."""

    score: float
    correct_answers: int
    total_questions: int
    duration_seconds: int | None = None
    completed_at: datetime


class RecommendationTransitionSummary(BaseModel):
    """Transición de estado de la recomendación asociada."""

    recommendation_id: UUID
    previous_status: str
    current_status: str


class AdaptationProcessSummary(BaseModel):
    """Estado y diagnóstico del procesamiento adaptativo de Fase B."""

    status: str
    recoverable: bool = False
    error_code: str | None = None
    new_recommendations_count: int = 0
    updated_at: datetime | None = None


class RelearningStatusSummary(BaseModel):
    """Progress summary for Nelson (1985) relearning-to-criterion activities (HE3)."""

    is_relearning: bool = True
    mastery_criterion_percent: float
    criterion_met: bool
    attempts_used: int
    max_attempts: int
    cumulative_seconds: int
    can_retry: bool


class SubmitAttemptResponse(BaseModel):
    """Confirmation when an attempt is finalized and scored."""

    attempt_id: UUID
    activity_id: UUID | None = None
    activity_type: ActivityType | None = None
    status: AttemptStatus
    score: float | None = None
    total_questions: int | None = None
    correct_answers: int | None = None
    completed_at: datetime | None = None
    evaluation: AttemptEvaluationSummary | None = None
    recommendation_transition: RecommendationTransitionSummary | None = None
    adaptation: AdaptationProcessSummary | None = None
    relearning_status: RelearningStatusSummary | None = None


class RecoverAdaptationResponse(BaseModel):
    """Response returned when recovering adaptive processing for a completed attempt."""

    attempt_id: UUID
    status: AttemptStatus
    evaluation: AttemptEvaluationSummary | None = None
    recommendation_transition: RecommendationTransitionSummary | None = None
    adaptation: AdaptationProcessSummary
    already_completed: bool = False


class AttemptQuestionReview(BaseModel):
    """Detailed question breakdown shown in results feedback."""

    question_id: UUID
    question_text: str
    knowledge_component_id: UUID
    knowledge_component_name: str
    selected_option_id: UUID | None = None
    selected_option_text: str = "No respondida"
    is_correct: bool
    correct_option_id: UUID | None = None
    correct_option_text: str | None = None
    explanation: str | None = None


class KCResultSummary(BaseModel):
    """Summary of performance per Knowledge Component for the attempt."""

    knowledge_component_id: UUID
    knowledge_component_name: str
    total_questions: int
    correct_answers: int
    mastery_rate: float


class AttemptResultsResponse(BaseModel):
    """Comprehensive results report of a completed attempt for student/teacher."""

    attempt_id: UUID
    activity_id: UUID
    activity_title: str
    activity_type: ActivityType | None = None
    course_name: str
    student_id: UUID
    student_name: str
    started_at: datetime
    completed_at: datetime | None
    score: float
    total_questions: int
    correct_answers: int
    questions: list[AttemptQuestionReview]
    kc_summaries: list[KCResultSummary]
    relearning_status: RelearningStatusSummary | None = None


class StudentCourseItem(BaseModel):
    """Course and section enrollment representation for the authenticated student."""

    course_id: UUID
    course_code: str
    course_name: str
    description: str | None = None
    section_id: UUID
    section_name: str
    study_condition: StudyConditionEnum = StudyConditionEnum.EXPERIMENTAL

    model_config = ConfigDict(from_attributes=True)


class StudentCourseCard(BaseModel):
    """Enriched course card with progress and active activity count."""
    course_id: UUID
    course_code: str
    course_name: str
    description: str | None = None
    section_id: UUID
    section_name: str
    study_condition: StudyConditionEnum = StudyConditionEnum.EXPERIMENTAL
    units_count: int = 0
    kcs_count: int = 0
    active_activities_count: int = 0
    completed_activities_count: int = 0
    progress_percentage: float = 0.0

    model_config = ConfigDict(from_attributes=True)


class UpcomingReviewItem(BaseModel):
    """Upcoming spaced repetition review item for the student."""
    recommendation_id: UUID | None = None
    knowledge_component_id: UUID
    knowledge_component_name: str
    course_name: str
    scheduled_for: datetime | None = None
    estimated_minutes: int = 5
    is_urgent: bool = False
    priority_label: str = "Recomendado"


class StudentAnalyticsSummary(BaseModel):
    """Objective aggregate learning telemetry without fabricated streaks."""
    weekly_learning_minutes: int = 0
    completed_activities_count: int = 0
    total_answers: int = 0
    observed_accuracy_percentage: float = 0.0
    reviewed_concepts_count: int = 0
    consolidated_concepts_count: int = 0
    total_concepts_count: int = 0


class StudentDashboardResponse(BaseModel):
    """Consolidated payload for student dashboard."""
    student_name: str
    student_code: str | None = None
    enrolled_courses: list[StudentCourseCard] = Field(default_factory=list)
    analytics: StudentAnalyticsSummary = Field(default_factory=StudentAnalyticsSummary)
    upcoming_reviews: list[UpcomingReviewItem] = Field(default_factory=list)
    recent_activities: list[StudentActivityListItem] = Field(default_factory=list)
    plan_state: PlanStateEnum = PlanStateEnum.NO_CONTENT_AVAILABLE
    study_condition: StudyConditionEnum = StudyConditionEnum.EXPERIMENTAL
    quarantine_active: bool = False
    quarantine_ends_at: datetime | None = None
    next_review_available_at: datetime | None = None
    pending_adaptation_attempt_id: UUID | None = None
    cold_start_context: ColdStartContext = Field(default_factory=ColdStartContext)
    learning_plan: list[RecommendationItemResponse] = Field(default_factory=list)
    summary: dict[str, int] | None = None
    last_activity: dict[str, Any] | None = None


class ScoreEvolutionItem(BaseModel):
    """Score progress entry for evolution chart."""
    date: str
    accuracy: float
    activity_title: str


class KCObservedMetrics(BaseModel):
    """Métricas empíricas observadas del estudiante en un componente de conocimiento."""
    attempts_count: int = 0
    total_answers: int = 0
    correct_answers: int = 0
    observed_accuracy: float = 0.0
    completed_reviews: int = 0
    last_activity_at: datetime | None = None


class KCPredictiveEstimate(BaseModel):
    """Estimaciones predictivas del modelo de retención con metadatos y disclaimer ético."""
    p_mastery: float | None = None
    estimated_retention: float | None = None
    confidence: float | None = None
    retention_band: str = "exploring"
    model_version: str | None = None
    estimated_at: datetime | None = None
    disclaimer_code: str = "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"


class StudentKCMasteryProgress(BaseModel):
    """Breakdown of Knowledge Component progress differentiating observed vs retention."""
    kc_id: UUID
    kc_name: str
    unit_title: str
    observed_accuracy: float
    total_answers: int
    status: str
    estimated_retention: float | None = None
    is_cold_start: bool = True
    knowledge_component_id: UUID | None = None
    knowledge_component_name: str | None = None
    course_name: str | None = None
    retention_band: str | None = None
    model_version: str | None = None
    disclaimer_code: str | None = None
    observed_metrics: KCObservedMetrics | None = None
    predictive_estimate: KCPredictiveEstimate | None = None


class StudentProgressActivityHistory(BaseModel):
    """Historical quiz attempt completed by the student."""
    attempt_id: UUID
    activity_id: UUID
    activity_title: str
    course_name: str
    completed_at: datetime
    score: float
    status: str


class StudentProgressDetailResponse(BaseModel):
    """Comprehensive progress view separating observed performance from retention estimation."""
    analytics: StudentAnalyticsSummary
    evolution: list[ScoreEvolutionItem]
    kc_breakdown: list[StudentKCMasteryProgress]
    activity_history: list[StudentProgressActivityHistory]

