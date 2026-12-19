"""Schemas for pedagogical adaptation and spaced review recommendations."""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field


class RecommendationStatusEnum(str, Enum):
    """Lifecycle status of a learning recommendation."""

    PENDING = "pending"
    DELIVERED = "delivered"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    DISMISSED = "dismissed"
    EXPIRED = "expired"


class LearningOriginEnum(str, Enum):
    """Origin context of student interaction with content or quizzes."""

    RECOMMENDATION = "recommendation"
    CATALOG = "catalog"
    DIAGNOSTIC = "diagnostic"
    DIRECT = "direct"
    LEGACY_UNKNOWN = "legacy_unknown"


class AdaptationStatusEnum(str, Enum):
    """Processing status of predictive and adaptive inference for attempts."""

    NOT_APPLICABLE = "not_applicable"
    PENDING = "pending"
    COMPLETED = "completed"
    FAILED = "failed"


class ReasonCodeEnum(str, Enum):
    """Standard reason codes for student-facing empathic explanations."""

    COLD_START_INITIAL = "COLD_START_INITIAL"
    SCHEDULED_CANONICAL = "SCHEDULED_CANONICAL"
    BELOW_CONSOLIDATION_THRESHOLD = "BELOW_CONSOLIDATION_THRESHOLD"
    PROJECTED_DECAY_WINDOW = "PROJECTED_DECAY_WINDOW"
    TEACHER_ASSIGNED = "TEACHER_ASSIGNED"


class RetentionBandEnum(str, Enum):
    """Empathetic retention categorization bands."""

    CONSOLIDATED = "consolidated"
    IDEAL_REVIEW = "ideal_review"
    SUGGESTED_REINFORCEMENT = "suggested_reinforcement"
    EXPLORING = "exploring"


class PlanStateEnum(str, Enum):
    """Deterministic states of the student's learning and review plan."""

    ACTIVE_IN_PROGRESS = "active_in_progress"
    ACTIVE_RECOMMENDATIONS = "active_recommendations"
    COOLDOWN_ALL_ACTIVE = "cooldown_all_active"
    ALL_UP_TO_DATE = "all_up_to_date"
    COLD_START_DIAGNOSTIC = "cold_start_diagnostic"
    COLD_START_TEACHER_PATH = "cold_start_teacher_path"
    COLD_START_CATALOG = "cold_start_catalog"
    NO_CONTENT_AVAILABLE = "no_content_available"
    CONTROL_GROUP_STANDARD = "control_group_standard"
    QUARANTINE_ACTIVE = "quarantine_active"


class RecommendationMethodEnum(str, Enum):
    """Algorithmic rationale for recommendation generation."""

    PREDICTIVE_MODEL = "predictive_model"
    RULE_BASED_FALLBACK = "rule_based_fallback"
    TEACHER_ASSIGNED = "teacher_assigned"


class MicrocontentSummary(BaseModel):
    """Brief metadata for recommended microcontent."""

    id: uuid.UUID
    title: str
    content_type: str
    estimated_duration_seconds: int


class RecommendationItemResponse(BaseModel):
    """Spaced review recommendation presented to student or teacher."""

    id: uuid.UUID
    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    course_name: str | None = None
    microcontent: MicrocontentSummary
    selection_method: RecommendationMethodEnum
    decision_reason: str = ""
    status: RecommendationStatusEnum
    priority_rank: int = 1
    reason_code: str | None = None
    retention_band: str | None = None
    requires_quiz: bool = False
    linked_activity_id: uuid.UUID | None = None
    policy_version: str | None = "1.0.0"
    model_version: str | None = None
    predicted_forgetting_time_seconds: float | None = None
    p_now: float | None = None
    p_168h: float | None = None
    threshold_used: float | None = None
    created_at: datetime
    started_at: datetime | None = None
    scheduled_for: datetime | None = None
    cooldown_until: datetime | None = None
    expires_at: datetime | None = None
    completed_at: datetime | None = None
    is_pending: bool = True


class RecommendationStartRequest(BaseModel):
    """Optional payload to start a recommendation with an idempotency key."""

    idempotency_key: uuid.UUID | None = None


class RecommendationStartResponse(BaseModel):
    """Response returned upon starting a learning recommendation."""

    recommendation_id: uuid.UUID
    status: RecommendationStatusEnum
    started_at: datetime
    microcontent_id: uuid.UUID
    requires_quiz: bool
    linked_activity_id: uuid.UUID | None = None
    already_started: bool = False


class ColdStartContext(BaseModel):
    """Guidance context when student is in cold-start or onboarding state."""

    diagnostic_activity_id: uuid.UUID | None = None
    diagnostic_title: str | None = None
    initial_microcontent_id: uuid.UUID | None = None
    initial_microcontent_title: str | None = None


class CompleteRecommendationResponse(BaseModel):
    """Response returned when marking a recommendation as completed."""

    id: uuid.UUID
    status: RecommendationStatusEnum
    completed_at: datetime
    message: str


class EvaluationResultItem(BaseModel):
    """Individual decision outcome for a single Knowledge Component."""

    knowledge_component_id: uuid.UUID
    knowledge_component_name: str
    decision: str = Field(
        ...,
        description="One of: 'recommended', 'cooldown_active', 'retention_sufficient', 'no_content_available', 'fallback_applied'",
    )
    recommendation_id: uuid.UUID | None = None
    selection_method: RecommendationMethodEnum | None = None
    model_version: str | None = None
    predicted_forgetting_time_seconds: float | None = None
    reason: str


class AdaptationEvaluationResponse(BaseModel):
    """Summary of adaptation evaluation across all student KCs."""

    student_id: uuid.UUID
    evaluated_at: datetime
    decisions: list[EvaluationResultItem] = Field(default_factory=list)
    recommendations_created: int = 0
