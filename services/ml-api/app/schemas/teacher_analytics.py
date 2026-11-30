"""Pydantic v2 schemas for teacher telemetry, dashboard, roster, student follow-up, and reports."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.learning import (
    KCObservedMetrics,
    KCPredictiveEstimate,
    ScoreEvolutionItem,
)

LOW_SAMPLE_MIN_STUDENTS = 5
LOW_SAMPLE_MIN_EVENTS = 15
DEFAULT_PREDICTIVE_DISCLAIMER_CODE = "ESTIMATE_NOT_DIRECT_FORGETTING_MEASURE"


def compute_low_sample_warning(
    sample_size_students: int,
    sample_size_events: int,
) -> bool:
    """Return True when aggregate evidence is below statistical caution thresholds."""
    return (
        sample_size_students < LOW_SAMPLE_MIN_STUDENTS
        or sample_size_events < LOW_SAMPLE_MIN_EVENTS
    )


class SampleMetadata(BaseModel):
    """Explicit sample-size and temporal window metadata for educational aggregates."""

    sample_size_students: int = 0
    sample_size_events: int = 0
    period_start: datetime | None = None
    period_end: datetime | None = None
    low_sample_warning: bool = True


class ProficiencyDistributionItem(BaseModel):
    requiring_reinforcement: int = 0
    in_progress: int = 0
    consolidated: int = 0
    insufficient_evidence: int = 0


class TeacherStudentQuickItem(BaseModel):
    id: uuid.UUID
    name: str
    code: str | None = None
    section_name: str
    accuracy: float | None = None
    weak_kc_name: str | None = None
    sample_size: int = 0
    low_sample_warning: bool = True


class TeacherSectionSummary(BaseModel):
    id: uuid.UUID
    name: str
    course_id: uuid.UUID
    course_name: str
    students_count: int = 0


class TeacherObservedSummary(BaseModel):
    """Strictly empirical observed learning metrics without predictive extrapolation."""

    participating_students: int = 0
    total_attempts: int = 0
    completed_attempts: int = 0
    total_answers: int = 0
    correct_answers: int = 0
    average_accuracy: float | None = None
    average_score: float | None = None
    period_start: datetime | None = None
    period_end: datetime | None = None


class RetentionBandDistribution(BaseModel):
    """Distribution of empathetic retention bands estimated by the predictive model."""

    consolidated: int = 0
    ideal_review: int = 0
    suggested_reinforcement: int = 0
    exploring: int = 0


class TeacherPredictiveSummary(BaseModel):
    """Read-only predictive consolidation summary separated from direct observations."""

    students_with_estimates: int = 0
    kcs_with_estimates: int = 0
    average_p_mastery: float | None = None
    average_estimated_retention: float | None = None
    retention_band_distribution: RetentionBandDistribution = Field(
        default_factory=RetentionBandDistribution
    )
    latest_model_version: str | None = None
    last_estimated_at: datetime | None = None
    disclaimer_code: str = DEFAULT_PREDICTIVE_DISCLAIMER_CODE


class AdaptiveRecommendationsStatusSummary(BaseModel):
    """Exact counts of adaptive recommendations across real PostgreSQL lifecycle states."""

    pending: int = 0
    delivered: int = 0
    in_progress: int = 0
    completed: int = 0
    expired: int = 0
    dismissed: int = 0
    total: int = 0


class TopRecommendedKCItem(BaseModel):
    """Knowledge Component ranked by adaptive recommendation frequency."""

    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    course_name: str | None = None
    recommendations_count: int = 0
    pending_count: int = 0
    in_progress_count: int = 0
    completed_count: int = 0
    expired_count: int = 0
    sample_size_students: int = 0


class NoContentAvailableKCItem(BaseModel):
    """Active KC in teacher sections without any published microcontent in catalog."""

    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    course_id: uuid.UUID
    course_name: str
    unit_title: str | None = None
    affected_students_count: int = 0
    published_microcontents_count: int = 0


class AdaptiveCycleSummary(BaseModel):
    """Operational telemetry of the adaptive spaced-review loop for teacher oversight."""

    recommendations_by_status: AdaptiveRecommendationsStatusSummary = Field(
        default_factory=AdaptiveRecommendationsStatusSummary
    )
    top_recommended_kcs: list[TopRecommendedKCItem] = Field(default_factory=list)
    no_content_available_kcs: list[NoContentAvailableKCItem] = Field(
        default_factory=list
    )


class TeacherDashboardResponse(SampleMetadata):
    """Aggregate KPIs, observed/predictive summaries, and adaptive cycle for teacher dashboard."""

    model_config = ConfigDict(from_attributes=True)

    teacher_name: str
    total_students: int
    total_courses: int
    total_sections: int
    published_activities: int
    total_attempts: int
    total_answers: int = 0
    average_accuracy: float | None = None
    active_recommendations_count: int
    completed_reviews_count: int
    proficiency_distribution: ProficiencyDistributionItem
    students_requiring_reinforcement: list[TeacherStudentQuickItem]
    students_on_track: list[TeacherStudentQuickItem]
    sections: list[TeacherSectionSummary]
    observed_summary: TeacherObservedSummary = Field(
        default_factory=TeacherObservedSummary
    )
    predictive_summary: TeacherPredictiveSummary = Field(
        default_factory=TeacherPredictiveSummary
    )
    adaptive_cycle: AdaptiveCycleSummary = Field(default_factory=AdaptiveCycleSummary)


class TeacherKCDetailItem(BaseModel):
    id: uuid.UUID
    name: str
    difficulty_prior: float
    microcontents_count: int = 0
    published_microcontents_count: int = 0
    questions_count: int = 0
    published_activities_count: int = 0


class TeacherUnitItem(BaseModel):
    id: uuid.UUID
    title: str
    order_index: int
    kcs: list[TeacherKCDetailItem] = Field(default_factory=list)


class TeacherCourseDetail(BaseModel):
    """Course details with assigned sections, units, and KCs."""

    model_config = ConfigDict(from_attributes=True)

    course_id: uuid.UUID
    code: str
    name: str
    description: str | None = None
    is_active: bool
    sections: list[TeacherSectionSummary] = Field(default_factory=list)
    units: list[TeacherUnitItem] = Field(default_factory=list)
    published_activities_count: int = 0
    microcontents_count: int = 0


class TeacherStudentPredictiveSnapshot(BaseModel):
    """Read-only predictive mastery/retention snapshot for one student."""

    average_p_mastery: float | None = None
    average_estimated_retention: float | None = None
    retention_band: str = "exploring"
    kcs_with_estimates: int = 0
    latest_model_version: str | None = None
    last_estimated_at: datetime | None = None
    disclaimer_code: str = DEFAULT_PREDICTIVE_DISCLAIMER_CODE


class TeacherStudentRecord(BaseModel):
    """Student roster row with observed indicators and read-only predictive snapshot."""

    model_config = ConfigDict(from_attributes=True)

    student_id: uuid.UUID
    student_code: str | None = None
    student_id_pseudo: uuid.UUID | None = None
    full_name: str
    section_id: uuid.UUID
    section_name: str
    course_id: uuid.UUID | None = None
    course_name: str | None = None
    completed_activities: int
    total_answers: int
    observed_accuracy: float | None = None
    status: str  # "Consolidado", "En proceso", "Refuerzo sugerido", "Sin evidencia suficiente"
    active_recommendations_count: int
    completed_reviews_count: int = 0
    sample_size_events: int = 0
    low_sample_warning: bool = True
    last_active_at: datetime | None = None
    predictive_summary: TeacherStudentPredictiveSnapshot = Field(
        default_factory=TeacherStudentPredictiveSnapshot
    )


class TeacherStudentKCDetail(SampleMetadata):
    """Per-KC breakdown for an authorized student separating observed vs predictive blocks."""

    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    course_name: str | None = None
    unit_title: str
    observed_metrics: KCObservedMetrics
    predictive_estimate: KCPredictiveEstimate


class TeacherStudentActivityHistoryItem(BaseModel):
    """Observed quiz attempt record for an authorized student within teacher sections."""

    attempt_id: uuid.UUID
    activity_id: uuid.UUID
    activity_title: str
    activity_type: str
    course_name: str
    section_name: str
    attempt_number: int
    status: str
    origin: str
    score: float | None = None
    correct_answers: int = 0
    total_questions: int = 0
    started_at: datetime
    completed_at: datetime | None = None
    adaptation_status: str


class TeacherStudentRecommendationItem(BaseModel):
    """Recommendation history entry for an authorized student."""

    id: uuid.UUID
    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    microcontent_title: str
    status: str
    selection_method: str
    reason_code: str | None = None
    retention_band: str | None = None
    requires_quiz: bool = False
    linked_activity_id: uuid.UUID | None = None
    policy_version: str | None = None
    model_version: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    expires_at: datetime | None = None


class TeacherStudentObservedSummary(BaseModel):
    """Aggregate observed telemetry for an individual student."""

    completed_activities: int = 0
    total_attempts: int = 0
    total_answers: int = 0
    correct_answers: int = 0
    observed_accuracy: float | None = None
    average_score: float | None = None
    status: str = "Sin evidencia suficiente"
    completed_reviews_count: int = 0
    active_recommendations_count: int = 0
    total_study_minutes: int = 0
    last_active_at: datetime | None = None


class TeacherStudentDetailResponse(SampleMetadata):
    """Detailed authorized student follow-up view for assigned teachers (no PII exposed)."""

    model_config = ConfigDict(from_attributes=True)

    student_id: uuid.UUID
    student_code: str | None = None
    student_id_pseudo: uuid.UUID | None = None
    full_name: str
    sections: list[TeacherSectionSummary] = Field(default_factory=list)
    observed_summary: TeacherStudentObservedSummary = Field(
        default_factory=TeacherStudentObservedSummary
    )
    predictive_summary: TeacherStudentPredictiveSnapshot = Field(
        default_factory=TeacherStudentPredictiveSnapshot
    )
    kc_breakdown: list[TeacherStudentKCDetail] = Field(default_factory=list)
    activity_history: list[TeacherStudentActivityHistoryItem] = Field(
        default_factory=list
    )
    score_evolution: list[ScoreEvolutionItem] = Field(default_factory=list)
    recommendations: list[TeacherStudentRecommendationItem] = Field(
        default_factory=list
    )


class TeacherAiInsight(BaseModel):
    title: str
    message: str
    recommended_focus_kc: str | None = None


class SectionReportsMetric(SampleMetadata):
    section_id: uuid.UUID
    section_name: str
    course_id: uuid.UUID | None = None
    course_name: str | None = None
    students_count: int
    completed_attempts: int
    total_answers: int = 0
    average_score: float | None = None
    average_accuracy: float | None = None
    reviews_completed: int


class HeatmapKCItem(BaseModel):
    id: uuid.UUID
    name: str


class HeatmapStudentRow(BaseModel):
    student_id: uuid.UUID
    student_name: str
    student_code: str | None = None
    section_name: str
    kcs: dict[str, dict[str, Any]]  # kc_id -> {"accuracy": 85.0, "status": ..., "sample_size": ...}


class HeatmapData(BaseModel):
    kcs: list[HeatmapKCItem]
    rows: list[HeatmapStudentRow]


class TeacherKCObservedMetrics(BaseModel):
    """Cohort-level observed performance for one Knowledge Component."""

    students_evaluated: int = 0
    total_answers: int = 0
    correct_answers: int = 0
    observed_accuracy: float | None = None
    completed_reviews: int = 0


class TeacherKCPredictiveSummary(BaseModel):
    """Cohort-level read-only predictive estimate for one Knowledge Component."""

    students_with_estimates: int = 0
    average_p_mastery: float | None = None
    average_estimated_retention: float | None = None
    retention_band: str = "exploring"
    model_version: str | None = None
    last_estimated_at: datetime | None = None
    disclaimer_code: str = DEFAULT_PREDICTIVE_DISCLAIMER_CODE


class KCPerformanceItem(SampleMetadata):
    kc_id: uuid.UUID
    kc_name: str
    course_name: str | None = None
    unit_title: str | None = None
    average_accuracy: float | None = None
    students_evaluated: int
    observed_metrics: TeacherKCObservedMetrics = Field(
        default_factory=TeacherKCObservedMetrics
    )
    predictive_estimate: TeacherKCPredictiveSummary = Field(
        default_factory=TeacherKCPredictiveSummary
    )


class TeacherQuestionErrorMetric(SampleMetadata):
    """Question ranked by observed error rate alongside explicit sample size."""

    question_id: uuid.UUID
    question_text: str
    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    activity_id: uuid.UUID | None = None
    activity_title: str | None = None
    total_answers: int = 0
    incorrect_answers: int = 0
    correct_answers: int = 0
    error_rate: float | None = None
    accuracy_rate: float | None = None


class ScoreDistributionBucket(BaseModel):
    """Observed quiz score distribution bucket across completed attempts."""

    label: str
    min_score: float
    max_score: float
    attempts_count: int = 0
    students_count: int = 0
    percentage: float = 0.0


class GrowthTrajectoryItem(SampleMetadata):
    """Weekly observed accuracy from immutable answer_events."""

    period: str
    historical_observed: float | None = None
    sample_size: int = 0


class ActivityTypeBreakdownItem(SampleMetadata):
    """Observed evaluation summary grouped by experimental activity purpose."""

    activity_type: str
    activities_count: int = 0
    completed_attempts: int = 0
    average_score: float | None = None
    average_accuracy: float | None = None


class TeacherReportsResponse(SampleMetadata):
    """Comprehensive analytics and telemetry report for teachers."""

    model_config = ConfigDict(from_attributes=True)

    ai_insight: TeacherAiInsight | None = None
    sections_summary: list[SectionReportsMetric]
    mastery_heatmap: HeatmapData
    kc_performance_overview: list[KCPerformanceItem]
    retention_growth_trajectory: list[GrowthTrajectoryItem]
    top_error_questions: list[TeacherQuestionErrorMetric] = Field(
        default_factory=list
    )
    score_distribution: list[ScoreDistributionBucket] = Field(default_factory=list)
    activity_type_breakdown: list[ActivityTypeBreakdownItem] = Field(
        default_factory=list
    )
    observed_summary: TeacherObservedSummary = Field(
        default_factory=TeacherObservedSummary
    )
    predictive_summary: TeacherPredictiveSummary = Field(
        default_factory=TeacherPredictiveSummary
    )
    adaptive_cycle: AdaptiveCycleSummary = Field(default_factory=AdaptiveCycleSummary)
