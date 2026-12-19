"""Pydantic v2 schemas for pseudonymized research exports (Zero PII — Ley N.° 29733)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.activities import ActivityType, AttemptStatus, StudyConditionEnum
from app.schemas.adaptation import (
    LearningOriginEnum,
    RecommendationMethodEnum,
    RecommendationStatusEnum,
)


class ResearchInteractionLogRow(BaseModel):
    """Single row from public.view_research_interaction_logs (zero PII)."""

    event_id: UUID
    tenant_id: UUID
    student_id_pseudo: UUID
    section_id: UUID
    study_condition: StudyConditionEnum
    course_id: UUID
    activity_id: UUID
    activity_type: ActivityType
    attempt_id: UUID
    attempt_origin: LearningOriginEnum
    recommendation_id: UUID | None = None
    knowledge_component_id: UUID
    question_id: UUID
    question_difficulty_prior: float | None = None
    is_correct: bool
    response_time_seconds: float
    response_time_ms: int | None = None
    attempt_number: int
    question_sequence: int
    attempt_status: AttemptStatus
    criterion_met: bool | None = None
    event_timestamp: datetime
    model_version: str | None = None
    predicted_recall_probability: float | None = None
    predicted_forgetting_risk: float | None = None


class ResearchInteractionLogsExportResponse(BaseModel):
    """Envelope for pseudonymized interaction log exports."""

    generated_at: datetime
    row_count: int
    pii_stripped: bool = True
    rows: list[ResearchInteractionLogRow] = Field(default_factory=list)


class ResearchRetentionSummaryRow(BaseModel):
    """Per-student retention & relearning summary row (O0/O1/O2 + HE3)."""

    student_id_pseudo: UUID
    section_id: UUID
    study_condition: StudyConditionEnum
    course_id: UUID
    diagnostic_score_o0: float | None = None
    immediate_score_o1: float | None = None
    delayed_score_o2: float | None = None
    absolute_retention_loss: float | None = None
    relative_retention_loss: float | None = None
    o1_completed_at: datetime | None = None
    o2_completed_at: datetime | None = None
    retention_interval_hours: float | None = None
    relearning_criterion_met: bool | None = None
    relearning_attempts_to_criterion: int | None = None
    relearning_seconds_to_criterion: int | None = None


class ResearchRetentionSummaryExportResponse(BaseModel):
    """Envelope for retention summary exports."""

    generated_at: datetime
    row_count: int
    pii_stripped: bool = True
    rows: list[ResearchRetentionSummaryRow] = Field(default_factory=list)


class ResearchRecommendationAuditRow(BaseModel):
    """Pseudonymized adaptive recommendation decision audit record."""

    recommendation_id: UUID
    student_id_pseudo: UUID
    section_id: UUID
    study_condition: StudyConditionEnum
    knowledge_component_id: UUID
    selection_method: RecommendationMethodEnum
    p_now: float | None = None
    p_168h: float | None = None
    threshold_used: float | None = None
    status: RecommendationStatusEnum
    policy_version: str | None = None
    model_version: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    requires_quiz: bool = False


class ResearchRecommendationsAuditExportResponse(BaseModel):
    """Envelope for adaptive recommendation audit exports."""

    generated_at: datetime
    row_count: int
    pii_stripped: bool = True
    rows: list[ResearchRecommendationAuditRow] = Field(default_factory=list)
