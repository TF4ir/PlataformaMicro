"""Study-arm and quarantine window guard for quasi-experimental protocol isolation.

Single source of truth queried by AdaptationEngine, LearningRepository,
recommendations router, and dashboard decay refresh.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

import asyncpg

from app.schemas.activities import StudyConditionEnum

NON_ADAPTIVE_ACTIVITY_TYPES: frozenset[str] = frozenset(
    {"immediate_assessment", "delayed_assessment", "relearning"}
)
PRACTICE_ACTIVITY_TYPES: frozenset[str] = frozenset(
    {"practice", "remediation", "retention_check"}
)


@dataclass(frozen=True)
class StudentStudyGuard:
    """Resolved experimental condition and quarantine state for a student."""

    study_condition: StudyConditionEnum
    is_pre_pilot: bool
    quarantine_active: bool
    quarantine_ends_at: datetime | None

    @property
    def is_experimental(self) -> bool:
        return self.study_condition == StudyConditionEnum.EXPERIMENTAL

    @property
    def adaptation_allowed(self) -> bool:
        return self.is_experimental and (not self.is_pre_pilot) and (not self.quarantine_active)


async def fetch_student_study_guard(
    conn: asyncpg.Connection,
    tenant_id: UUID,
    student_id: UUID,
    now: datetime | None = None,
) -> StudentStudyGuard:
    """Resolve study_condition, pre-pilot, and quarantine window from student's sections.

    Rules:
    - If a student has no enrollments, defaults to 'experimental' (backward-compatible
      for unit/legacy tests without section rows).
    - If at least one enrollment is 'experimental', the student is treated as experimental.
    - Pre-pilot is True only when experimental sections exist and ALL of them have
      pilot_start_at set in the future (pilot_start_at > now).
    - Quarantine is active when any enrolled section satisfies:
      quarantine_start_at <= now AND (quarantine_end_at IS NULL OR now < quarantine_end_at).
    """
    ref_now = now or datetime.now(UTC)

    rows = await conn.fetch(
        """
        SELECT
            s.study_condition::text AS study_condition,
            s.pilot_start_at,
            s.quarantine_start_at,
            s.quarantine_end_at
        FROM enrollments e
        JOIN sections s ON s.id = e.section_id
        WHERE e.tenant_id = $1 AND e.student_id = $2;
        """,
        tenant_id,
        student_id,
    )

    if not rows:
        return StudentStudyGuard(
            study_condition=StudyConditionEnum.EXPERIMENTAL,
            is_pre_pilot=False,
            quarantine_active=False,
            quarantine_ends_at=None,
        )

    exp_rows = [r for r in rows if r["study_condition"] == StudyConditionEnum.EXPERIMENTAL.value]
    if exp_rows:
        condition = StudyConditionEnum.EXPERIMENTAL
        is_pre_pilot = all(
            r["pilot_start_at"] is not None and r["pilot_start_at"] > ref_now
            for r in exp_rows
        )
    else:
        raw_cond = str(rows[0]["study_condition"])
        condition = (
            StudyConditionEnum(raw_cond)
            if raw_cond in {c.value for c in StudyConditionEnum}
            else StudyConditionEnum.CONTROL_NO_PLATFORM
        )
        is_pre_pilot = False

    quarantine_active = False
    quarantine_ends: list[datetime] = []
    for r in rows:
        q_start = r["quarantine_start_at"]
        q_end = r["quarantine_end_at"]
        if q_start is not None and q_start <= ref_now and (q_end is None or ref_now < q_end):
            quarantine_active = True
            if q_end is not None:
                quarantine_ends.append(q_end)

    return StudentStudyGuard(
        study_condition=condition,
        is_pre_pilot=is_pre_pilot,
        quarantine_active=quarantine_active,
        quarantine_ends_at=max(quarantine_ends) if quarantine_ends else None,
    )
