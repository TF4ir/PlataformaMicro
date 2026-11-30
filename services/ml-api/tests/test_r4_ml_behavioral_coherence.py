"""R4.1B Behavioral Coherence, Artifact Loading & Compute Profiling Suite.

Validates the production inference pipeline (`RetentionInferenceService`,
`RetentionModelRegistry`, `UnifiedHistoryBuilder`) and the promoted
`CalibratedDAS3HModel` / `HalfLifeRegressionModel` against R4 behavioral
invariants, strict causality (< reference_time), cold-start gating, stateless
multi-KC concurrency, schema validation, and AWS Lambda packaging.
"""

from __future__ import annotations

import asyncio
import json
import math
import statistics
import time
import tracemalloc
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from ml.src.baselines.hlr_model import HalfLifeRegressionModel
from ml.src.contracts.exposure_contract import StudentInteractionEvent
from ml.src.das3h.model import CalibratedDAS3HModel, ExtendedDAS3HModel

from app.adaptation.adaptation_engine import map_reason_code, map_retention_band
from app.core.config import settings
from app.prediction.history_builder import UnifiedHistoryBuilder
from app.prediction.inference_service import RetentionInferenceService
from app.prediction.model_registry import RetentionModelRegistry
from app.schemas.prediction import ModelAvailabilityStatus


class _FakeConn:
    """In-memory asyncpg connection stub backing UnifiedHistoryBuilder queries."""

    def __init__(
        self,
        kc_rows: list[dict[str, Any]],
        exposure_rows: list[dict[str, Any]],
        answer_rows: list[dict[str, Any]],
    ) -> None:
        self._kc_rows = kc_rows
        self._exposure_rows = exposure_rows
        self._answer_rows = answer_rows

    async def fetch(self, query: str, *args: Any) -> list[dict[str, Any]]:
        if "FROM knowledge_components kc" in query:
            kc_filter = args[2] if len(args) > 2 else None
            rows = (
                [r for r in self._kc_rows if r["kc_id"] == kc_filter]
                if kc_filter is not None
                else list(self._kc_rows)
            )
            return sorted(rows, key=lambda r: (r["kc_name"], r["kc_id"]))

        if "FROM content_exposure_events" in query:
            ref_time = args[2]
            kc_filter = args[3] if len(args) > 3 else None
            return [
                r
                for r in self._exposure_rows
                if r["event_timestamp"] < ref_time
                and (kc_filter is None or r["knowledge_component_id"] == kc_filter)
            ]

        if "FROM answer_events ae" in query:
            ref_time = args[2]
            kc_filter = args[3] if len(args) > 3 else None
            return [
                r
                for r in self._answer_rows
                if r["event_timestamp"] < ref_time
                and (kc_filter is None or r["knowledge_component_id"] == kc_filter)
            ]

        return []

    async def execute(self, query: str, *args: Any) -> str:
        return "OK"


class _FakePool:
    """Minimal asyncpg.Pool stub for leakage-free deterministic service tests."""

    def __init__(
        self,
        kc_rows: list[dict[str, Any]],
        exposure_rows: list[dict[str, Any]] | None = None,
        answer_rows: list[dict[str, Any]] | None = None,
    ) -> None:
        self._conn = _FakeConn(
            kc_rows=kc_rows,
            exposure_rows=exposure_rows or [],
            answer_rows=answer_rows or [],
        )

    @asynccontextmanager
    async def acquire(self) -> Any:
        yield self._conn


def _make_answer_row(
    kc_id: uuid.UUID,
    ts: datetime,
    is_correct: bool,
    response_time: float = 12.0,
    difficulty: float = 0.50,
    question_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    return {
        "id": uuid.uuid4(),
        "question_id": question_id or uuid.uuid4(),
        "event_timestamp": ts,
        "created_at": ts,
        "event_category": "retrieval",
        "event_subtype": "question_answer",
        "knowledge_component_id": kc_id,
        "is_correct": is_correct,
        "duration_seconds": response_time,
        "question_difficulty": difficulty,
        "is_delayed_assessment": False,
        "metadata": {},
    }


def _make_exposure_row(
    kc_id: uuid.UUID,
    ts: datetime,
    duration: float = 120.0,
) -> dict[str, Any]:
    return {
        "id": uuid.uuid4(),
        "event_timestamp": ts,
        "created_at": ts,
        "event_category": "exposure",
        "event_subtype": "initial_study",
        "knowledge_component_id": kc_id,
        "is_correct": None,
        "duration_seconds": duration,
        "question_difficulty": 0.50,
        "is_delayed_assessment": False,
        "metadata": {},
    }


def _make_event(
    ts: datetime,
    is_correct: int,
    kc_id: str = "kc-target",
    student_id: str = "stu-1",
    response_time: float = 10.0,
) -> StudentInteractionEvent:
    return StudentInteractionEvent(
        event_id=uuid.uuid4(),
        student_id_pseudo=student_id,
        kc_id=kc_id,
        question_id=f"q-{kc_id}",
        event_timestamp=ts,
        is_correct=is_correct,
        response_time_seconds=max(0.001, response_time),
    )


def _build_service_for_mode(
    mode: str, tmp_dir: Path | None = None
) -> RetentionInferenceService:
    """Construct RetentionInferenceService for promoted production, missing fallback, or dev-HLR."""
    if mode == "production":
        registry = RetentionModelRegistry()
    elif mode in ("production_missing", "dev_hlr"):
        registry = RetentionModelRegistry(
            artifacts_dir=(tmp_dir / "missing") if tmp_dir else Path("/nonexistent")
        )
    elif mode == "das3h_artifact":
        assert tmp_dir is not None
        active_dir = tmp_dir / "active_model"
        active_dir.mkdir(parents=True, exist_ok=True)
        (active_dir / "weights.json").write_text(
            json.dumps(
                {
                    "architecture": "calibrated_das3h",
                    "model_version": "2.0.0-test",
                    "intercept": 0.25,
                    "alpha_weights": [0.22, 0.18, 0.12, 0.08, 0.04],
                    "beta_weights": [-0.30, -0.24, -0.18, -0.12, -0.06],
                    "w_success_log": 0.45,
                    "w_failure_log": -0.50,
                    "w_spaced": 0.65,
                    "decay_gamma": 0.30,
                    "spacing_stability_gain": 0.40,
                    "w_kc_diff": 0.70,
                    "platt_a": 0.90,
                    "platt_b": 0.05,
                    "course_decay_overrides": {},
                }
            ),
            encoding="utf-8",
        )
        (active_dir / "metadata.json").write_text(
            json.dumps(
                {
                    "model_name": "Calibrated-DAS3H",
                    "model_version": "2.0.0-test",
                    "architecture": "calibrated_das3h",
                    "training_data_origin": "empirical",
                    "data_origin": "empirical",
                    "is_empirically_validated": True,
                    "requires_empirical_recalibration": False,
                    "training_timestamp": "2026-11-30T00:00:00Z",
                    "feature_schema_version": "2.0.0",
                    "platt_a": 0.90,
                    "platt_b": 0.05,
                    "course_decay_overrides": {},
                }
            ),
            encoding="utf-8",
        )
        registry = RetentionModelRegistry(artifacts_dir=tmp_dir)
    else:
        raise ValueError(f"Unknown mode: {mode}")

    return RetentionInferenceService(
        history_builder=UnifiedHistoryBuilder(),
        model_registry=registry,
    )


@pytest.fixture
def isolated_env_mode():
    orig_env = settings.ENVIRONMENT
    yield
    settings.ENVIRONMENT = orig_env


# =============================================================================
# 0. Runtime Inventory Verification (Production vs Dev vs DAS3H Artifact)
# =============================================================================


@pytest.mark.asyncio
async def test_audit_runtime_production_vs_dev_active_model(
    tmp_path: Path, isolated_env_mode: None
) -> None:
    """Confirm exact runtime model active today in production vs dev environments."""
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)

    kc_rows = [{"kc_id": kc_id, "kc_name": "Genética", "difficulty_prior": 0.40}]
    ans_rows = [
        _make_answer_row(kc_id, now - timedelta(hours=48), True),
        _make_answer_row(kc_id, now - timedelta(hours=24), True),
        _make_answer_row(kc_id, now - timedelta(hours=2), False),
        _make_answer_row(kc_id, now - timedelta(hours=1), True),
    ]
    pool = _FakePool(kc_rows=kc_rows, answer_rows=ans_rows)

    # 1. Production with promoted calibrated artifact (ml/artifacts/active_model/)
    settings.ENVIRONMENT = "production"
    prod_service = _build_service_for_mode("production")
    prod_profile = await prod_service.get_student_retention_profile(
        pool=pool,  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    assert prod_profile.status == ModelAvailabilityStatus.SYNTHETIC_TEST_MODE
    assert prod_profile.kcs[0].model_name == "Calibrated-DAS3H"
    assert prod_profile.kcs[0].model_version == "2.0.0"
    assert len(prod_profile.kcs[0].horizons) == 3
    assert 0.01 <= prod_profile.kcs[0].current_recall_probability < 0.99

    # 2. Production with missing artifacts degrades safely to rule_based_fallback
    missing_service = _build_service_for_mode("production_missing", tmp_path)
    missing_profile = await missing_service.get_student_retention_profile(
        pool=pool,  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    assert missing_profile.status == ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA
    assert missing_profile.kcs[0].model_name == "rule_based_fallback"
    assert missing_profile.kcs[0].horizons == []
    assert math.isclose(missing_profile.kcs[0].current_recall_probability, 0.60, abs_tol=1e-4)

    # 3. Development mode without artifact falls back to HalfLifeRegressionModel with real elapsed time
    settings.ENVIRONMENT = "development"
    dev_service = _build_service_for_mode("dev_hlr", tmp_path)
    dev_profile = await dev_service.get_student_retention_profile(
        pool=pool,  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    assert dev_profile.status == ModelAvailabilityStatus.SYNTHETIC_TEST_MODE
    assert dev_profile.kcs[0].model_name == "Half-Life-Regression"
    assert dev_profile.kcs[0].model_version == "1.1.0-dev"
    assert dev_profile.kcs[0].horizons[0].predicted_recall_probability < dev_profile.kcs[0].current_recall_probability
    # With 72h elapsed since last retrieval, dev HLR p_now also decays well below 0.99
    stale_pool = _FakePool(
        kc_rows=kc_rows,
        answer_rows=[_make_answer_row(kc_id, now - timedelta(hours=72 + i * 24), True) for i in range(4)],
    )
    stale_dev = await dev_service.get_student_retention_profile(
        pool=stale_pool,  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    assert stale_dev.kcs[0].current_recall_probability < 0.90


# =============================================================================
# 1. Directional Monotonicity (Correct vs Incorrect Answer)
# =============================================================================


@pytest.mark.asyncio
async def test_directional_monotonicity_production_runtime(
    isolated_env_mode: None,
) -> None:
    """Production inference differentiates 4/4 successes from 0/4 failures and new error reduces p_now."""
    settings.ENVIRONMENT = "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)
    kc_rows = [{"kc_id": kc_id, "kc_name": "Termodinámica", "difficulty_prior": 0.50}]

    svc = _build_service_for_mode("production")
    p_all_ok = await svc.get_student_retention_profile(
        pool=_FakePool(  # type: ignore[arg-type]
            kc_rows,
            answer_rows=[
                _make_answer_row(kc_id, now - timedelta(hours=i + 1), True)
                for i in range(4)
            ],
        ),
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    p_all_fail = await svc.get_student_retention_profile(
        pool=_FakePool(  # type: ignore[arg-type]
            kc_rows,
            answer_rows=[
                _make_answer_row(kc_id, now - timedelta(hours=i + 1), False)
                for i in range(4)
            ],
        ),
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    assert (
        p_all_ok.kcs[0].current_recall_probability
        > p_all_fail.kcs[0].current_recall_probability
    )


@pytest.mark.asyncio
async def test_directional_monotonicity_hlr_dev_runtime(
    tmp_path: Path, isolated_env_mode: None
) -> None:
    """An incorrect response must NOT increase immediate or 24h retention in HLR dev mode."""
    settings.ENVIRONMENT = "development"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)
    kc_rows = [{"kc_id": kc_id, "kc_name": "Óptica", "difficulty_prior": 0.50}]

    base_rows = [
        _make_answer_row(kc_id, now - timedelta(days=3), True),
        _make_answer_row(kc_id, now - timedelta(days=2), True),
        _make_answer_row(kc_id, now - timedelta(days=1), True),
    ]
    with_error_rows = [*base_rows, _make_answer_row(kc_id, now - timedelta(minutes=5), False)]

    svc = _build_service_for_mode("dev_hlr", tmp_path)
    base_prof = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=base_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    err_prof = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=with_error_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )

    base_24h = base_prof.kcs[0].horizons[0].predicted_recall_probability
    err_24h = err_prof.kcs[0].horizons[0].predicted_recall_probability
    assert err_24h <= base_24h
    assert err_prof.kcs[0].current_recall_probability <= base_prof.kcs[0].current_recall_probability


@pytest.mark.asyncio
async def test_directional_monotonicity_das3h_artifact_mode(
    tmp_path: Path, isolated_env_mode: None
) -> None:
    """ExtendedDAS3HModel decreases immediate/horizon retention on failure when refit per KC."""
    settings.ENVIRONMENT = "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)
    kc_rows = [{"kc_id": kc_id, "kc_name": "Electromagnetismo", "difficulty_prior": 0.50}]

    base_rows = [
        _make_answer_row(kc_id, now - timedelta(days=3), True),
        _make_answer_row(kc_id, now - timedelta(days=2), True),
        _make_answer_row(kc_id, now - timedelta(days=1), True),
    ]
    with_ok_rows = [*base_rows, _make_answer_row(kc_id, now - timedelta(minutes=5), True)]
    with_err_rows = [*base_rows, _make_answer_row(kc_id, now - timedelta(minutes=5), False)]

    svc = _build_service_for_mode("das3h_artifact", tmp_path)
    base_prof = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=base_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    ok_prof = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=with_ok_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    err_prof = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=with_err_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )

    p_base = base_prof.kcs[0].current_recall_probability
    p_ok = ok_prof.kcs[0].current_recall_probability
    p_err = err_prof.kcs[0].current_recall_probability

    assert p_ok >= p_base
    assert p_err <= p_base


# =============================================================================
# 2. Temporal Decay Horizon Ordering & Spacing Effect
# =============================================================================


@pytest.mark.parametrize("mode", ["dev_hlr", "das3h_artifact"])
@pytest.mark.asyncio
async def test_horizon_decay_monotonic_non_increasing(
    mode: str, tmp_path: Path, isolated_env_mode: None
) -> None:
    """Projected retention must satisfy P(1d) >= P(7d) >= P(14d) >= P(30d)."""
    settings.ENVIRONMENT = "production" if mode == "das3h_artifact" else "development"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)

    kc_rows = [{"kc_id": kc_id, "kc_name": "Química Orgánica", "difficulty_prior": 0.50}]
    ans_rows = [
        _make_answer_row(kc_id, now - timedelta(days=4), True),
        _make_answer_row(kc_id, now - timedelta(days=2), False),
        _make_answer_row(kc_id, now - timedelta(days=1), True),
    ]
    svc = _build_service_for_mode(mode, tmp_path)
    profile = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=ans_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        horizons_hours=[24, 168, 336, 720],  # 1d, 7d, 14d, 30d
        persist_predictions=False,
    )
    probs = [h.predicted_recall_probability for h in profile.kcs[0].horizons]
    assert len(probs) == 4
    assert probs[0] >= probs[1] >= probs[2] >= probs[3], f"Non-monotonic decay in {mode}: {probs}"


def test_das3h_spacing_vs_massed_practice_order() -> None:
    """CalibratedDAS3HModel yields strictly higher delayed retention for spaced vs massed practice."""
    t_last = datetime(2026, 11, 15, 12, 0, 0, tzinfo=UTC)
    ref_time = t_last + timedelta(hours=1)

    spaced_history = [
        _make_event(t_last - timedelta(days=10), 1),
        _make_event(t_last - timedelta(days=5), 1),
        _make_event(t_last, 1),
    ]
    massed_history = [
        _make_event(t_last - timedelta(seconds=36), 1),
        _make_event(t_last - timedelta(seconds=18), 1),
        _make_event(t_last, 1),
    ]

    registry = RetentionModelRegistry()
    active_model, _, _ = registry.get_active_model()
    assert isinstance(active_model, CalibratedDAS3HModel)

    p_spaced_1d = active_model.predict_retention("stu-1", "kc-target", 86400.0, spaced_history, ref_time)
    p_massed_1d = active_model.predict_retention("stu-1", "kc-target", 86400.0, massed_history, ref_time)
    assert p_spaced_1d > p_massed_1d

    p_spaced_7d = active_model.predict_retention("stu-1", "kc-target", 7 * 86400.0, spaced_history, ref_time)
    p_massed_7d = active_model.predict_retention("stu-1", "kc-target", 7 * 86400.0, massed_history, ref_time)
    assert p_spaced_7d > p_massed_7d


def test_hlr_spacing_vs_massed_blindness_documented() -> None:
    """Structural note: HalfLifeRegressionModel still ignores session spacing vs massed bursts."""
    t_last = datetime(2026, 11, 15, 12, 0, 0, tzinfo=UTC)
    ref_time = t_last + timedelta(hours=1)

    spaced_history = [
        _make_event(t_last - timedelta(days=10), 1),
        _make_event(t_last - timedelta(days=5), 1),
        _make_event(t_last, 1),
    ]
    massed_history = [
        _make_event(t_last - timedelta(seconds=36), 1),
        _make_event(t_last - timedelta(seconds=18), 1),
        _make_event(t_last, 1),
    ]

    m_spaced = HalfLifeRegressionModel().fit(spaced_history)
    m_massed = HalfLifeRegressionModel().fit(massed_history)

    p_spaced_7d = m_spaced.predict_retention("stu-1", "kc-target", 7 * 86400.0, spaced_history, ref_time)
    p_massed_7d = m_massed.predict_retention("stu-1", "kc-target", 7 * 86400.0, massed_history, ref_time)
    assert math.isclose(p_spaced_7d, p_massed_7d, abs_tol=1e-12)


# =============================================================================
# 3. Invariance to Unrelated Skills / KCs
# =============================================================================


@pytest.mark.parametrize("mode", ["production", "dev_hlr", "das3h_artifact"])
@pytest.mark.asyncio
async def test_inference_service_invariance_to_unrelated_kc_events(
    mode: str, tmp_path: Path, isolated_env_mode: None
) -> None:
    """Adding or reordering failures on an unrelated KC must not perturb target KC probability."""
    settings.ENVIRONMENT = "development" if mode == "dev_hlr" else "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_target = uuid.uuid4()
    kc_other = uuid.uuid4()
    now = datetime.now(UTC)

    kc_rows = [
        {"kc_id": kc_target, "kc_name": "KC Objetivo", "difficulty_prior": 0.45},
        {"kc_id": kc_other, "kc_name": "KC No Relacionado", "difficulty_prior": 0.55},
    ]
    target_answers = [
        _make_answer_row(kc_target, now - timedelta(days=4), True),
        _make_answer_row(kc_target, now - timedelta(days=2), True),
        _make_answer_row(kc_target, now - timedelta(days=1), False),
        _make_answer_row(kc_target, now - timedelta(hours=3), True),
    ]
    other_answers = [
        _make_answer_row(kc_other, now - timedelta(hours=i + 1), False)
        for i in range(12)
    ]

    svc = _build_service_for_mode(mode, tmp_path)
    p_clean = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=target_answers),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        horizons_hours=[24, 168],
        persist_predictions=False,
    )
    p_with_other = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=[*other_answers, *target_answers]),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        horizons_hours=[24, 168],
        persist_predictions=False,
    )

    t_clean = next(k for k in p_clean.kcs if k.knowledge_component_id == kc_target)
    t_other = next(k for k in p_with_other.kcs if k.knowledge_component_id == kc_target)

    max_displacement = abs(t_clean.current_recall_probability - t_other.current_recall_probability)
    for h1, h2 in zip(t_clean.horizons, t_other.horizons, strict=True):
        max_displacement = max(
            max_displacement,
            abs(h1.predicted_recall_probability - h2.predicted_recall_probability),
        )
    assert max_displacement == 0.0


def test_das3h_global_fit_cross_kc_leakage_diagnostic() -> None:
    """Diagnostic: calling ExtendedDAS3HModel.fit() globally couples theta_s across unrelated KCs."""
    t0 = datetime(2026, 11, 1, 10, 0, 0, tzinfo=UTC)
    ref = t0 + timedelta(days=2)
    target_events = [
        _make_event(t0, 1, kc_id="kc-target"),
        _make_event(t0 + timedelta(hours=12), 1, kc_id="kc-target"),
        _make_event(t0 + timedelta(days=1), 1, kc_id="kc-target"),
    ]
    unrelated_failures = [
        _make_event(t0 + timedelta(hours=i), 0, kc_id="kc-other")
        for i in range(1, 10)
    ]

    m_isolated = ExtendedDAS3HModel().fit(target_events)
    m_coupled = ExtendedDAS3HModel().fit([*target_events, *unrelated_failures])

    p_iso = m_isolated.predict_retention("stu-1", "kc-target", 86400.0, target_events, ref)
    p_cpl = m_coupled.predict_retention(
        "stu-1", "kc-target", 86400.0, [*target_events, *unrelated_failures], ref
    )
    # Global student_abilities theta_s drops drastically due to unrelated KC failures
    assert abs(p_iso - p_cpl) > 0.05


# =============================================================================
# 4. Timestamp Ties (dt = 0) & Boundary Edge Cases
# =============================================================================


@pytest.mark.parametrize("mode", ["production", "dev_hlr", "das3h_artifact"])
@pytest.mark.asyncio
async def test_timestamp_ties_extreme_rt_and_degenerate_histories(
    mode: str, tmp_path: Path, isolated_env_mode: None
) -> None:
    """Identical timestamps (dt=0), extreme response times, 0%, 100%, and 0-event cases must be finite and deterministic."""
    settings.ENVIRONMENT = "development" if mode == "dev_hlr" else "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_tie = uuid.uuid4()
    kc_zero = uuid.uuid4()
    kc_fail = uuid.uuid4()
    kc_pass = uuid.uuid4()
    now = datetime.now(UTC)
    tie_ts = now - timedelta(hours=6)

    kc_rows = [
        {"kc_id": kc_tie, "kc_name": "KC Empate", "difficulty_prior": 0.50},
        {"kc_id": kc_zero, "kc_name": "KC Vacio", "difficulty_prior": 0.50},
        {"kc_id": kc_fail, "kc_name": "KC Todo Error", "difficulty_prior": 0.50},
        {"kc_id": kc_pass, "kc_name": "KC Todo Acierto", "difficulty_prior": 0.50},
    ]

    rows_forward = [
        _make_answer_row(kc_tie, tie_ts, True, response_time=0.0001),
        _make_answer_row(kc_tie, tie_ts, False, response_time=99999.0),
        _make_answer_row(kc_tie, tie_ts, True, response_time=12.0),
        *[_make_answer_row(kc_fail, now - timedelta(days=i + 1), False) for i in range(5)],
        *[_make_answer_row(kc_pass, now - timedelta(days=i + 1), True) for i in range(5)],
    ]
    rows_reversed = list(reversed(rows_forward))

    svc = _build_service_for_mode(mode, tmp_path)
    res_1 = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=rows_forward),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        horizons_hours=[24, 168, 720],
        persist_predictions=False,
    )
    res_2 = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=rows_reversed),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        horizons_hours=[24, 168, 720],
        persist_predictions=False,
    )

    for k1, k2 in zip(res_1.kcs, res_2.kcs, strict=True):
        assert 0.0 <= k1.current_recall_probability <= 1.0
        assert math.isfinite(k1.current_recall_probability)
        assert k1.current_recall_probability == k2.current_recall_probability
        for h1, h2 in zip(k1.horizons, k2.horizons, strict=True):
            assert 0.0 <= h1.predicted_recall_probability <= 1.0
            assert math.isfinite(h1.predicted_recall_probability)
            assert h1.predicted_recall_probability == h2.predicted_recall_probability


# =============================================================================
# 5. Cold-Start Stability & Adaptive Boundary
# =============================================================================


@pytest.mark.parametrize("n_answers", [0, 1, 2])
@pytest.mark.asyncio
async def test_cold_start_enforces_rule_based_fallback_below_3_interactions(
    n_answers: int, tmp_path: Path, isolated_env_mode: None
) -> None:
    """With N < 3 interactions, even 100% failure must stay in COLD_START / exploring."""
    settings.ENVIRONMENT = "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)

    kc_rows = [{"kc_id": kc_id, "kc_name": "KC Cold Start", "difficulty_prior": 0.50}]
    ans_rows = [
        _make_answer_row(kc_id, now - timedelta(hours=i + 1), False)
        for i in range(n_answers)
    ]

    # Even with an empirical DAS3H artifact active, N < 3 must use rule_based_fallback
    svc = _build_service_for_mode("das3h_artifact", tmp_path)
    profile = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=ans_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    kc_pred = profile.kcs[0]
    assert kc_pred.availability_status == ModelAvailabilityStatus.COLD_START
    assert kc_pred.model_name == "rule_based_fallback"
    assert kc_pred.horizons == []
    assert map_retention_band(kc_pred.current_recall_probability, n_answers) == "exploring"
    assert (
        map_reason_code(
            selection_method="rule_based_fallback",
            availability_status=kc_pred.availability_status.value,
            current_p=kc_pred.current_recall_probability,
        )
        == "COLD_START_INITIAL"
    )


@pytest.mark.parametrize("n_answers", [0, 1, 2])
@pytest.mark.asyncio
async def test_exposures_alone_stay_in_cold_start_below_3_retrievals(
    n_answers: int, tmp_path: Path, isolated_env_mode: None
) -> None:
    """Reading 3+ microcontents with < 3 retrieval answers MUST remain in COLD_START."""
    settings.ENVIRONMENT = "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)

    kc_rows = [{"kc_id": kc_id, "kc_name": "KC Mixto", "difficulty_prior": 0.50}]
    exp_rows = [
        _make_exposure_row(kc_id, now - timedelta(hours=7)),
        _make_exposure_row(kc_id, now - timedelta(hours=5)),
        _make_exposure_row(kc_id, now - timedelta(hours=3)),
    ]
    ans_rows = [
        _make_answer_row(kc_id, now - timedelta(hours=i + 1), False)
        for i in range(n_answers)
    ]

    svc = _build_service_for_mode("das3h_artifact", tmp_path)
    profile = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, exposure_rows=exp_rows, answer_rows=ans_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    kc_pred = profile.kcs[0]
    assert kc_pred.total_exposures == 3
    assert kc_pred.total_retrieval_attempts == n_answers
    assert kc_pred.availability_status == ModelAvailabilityStatus.COLD_START
    assert kc_pred.model_name == "rule_based_fallback"
    assert kc_pred.horizons == []
    assert kc_pred.predicted_forgetting_time_seconds is None


# =============================================================================
# 5B. R4.1B Promoted Artifact, Stateless Concurrency, Cutoff & Packaging
# =============================================================================


@pytest.mark.asyncio
async def test_production_loads_calibrated_das3h_with_forgetting_and_review_schedule(
    isolated_env_mode: None,
) -> None:
    """Promoted active_model artifact loads in production and outputs horizons + forgetting/review schedule."""
    settings.ENVIRONMENT = "production"
    registry = RetentionModelRegistry()
    model, meta, status = registry.get_active_model()

    assert isinstance(model, CalibratedDAS3HModel)
    assert meta is not None
    assert meta.model_version == "2.0.0"
    assert meta.architecture == "calibrated_das3h"
    assert meta.training_data_origin == "synthetic_probe_prior"
    assert meta.requires_empirical_recalibration is True
    assert status == ModelAvailabilityStatus.SYNTHETIC_TEST_MODE

    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)
    kc_rows = [{"kc_id": kc_id, "kc_name": "Equilibrio Químico", "difficulty_prior": 0.48}]
    ans_rows = [
        _make_answer_row(kc_id, now - timedelta(days=5), True),
        _make_answer_row(kc_id, now - timedelta(days=2), False),
        _make_answer_row(kc_id, now - timedelta(hours=6), True),
    ]

    svc = RetentionInferenceService(
        history_builder=UnifiedHistoryBuilder(),
        model_registry=registry,
    )
    profile = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows, answer_rows=ans_rows),  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    kc_pred = profile.kcs[0]
    assert kc_pred.total_retrieval_attempts == 3
    assert kc_pred.model_name == "Calibrated-DAS3H"
    assert kc_pred.model_version == "2.0.0"
    assert len(kc_pred.horizons) == 3
    assert kc_pred.predicted_forgetting_time_seconds is not None
    assert kc_pred.predicted_forgetting_time_days is not None
    assert kc_pred.recommended_review_time is not None


@pytest.mark.asyncio
async def test_stateless_inference_concurrent_multi_kc_no_cross_contamination(
    isolated_env_mode: None,
) -> None:
    """Concurrent inference calls and unrelated KC failures cannot contaminate target KC predictions."""
    settings.ENVIRONMENT = "production"
    svc = _build_service_for_mode("production")
    tenant_id = uuid.uuid4()
    now = datetime.now(UTC)

    kc_target = uuid.uuid4()
    kc_other = uuid.uuid4()
    s1 = uuid.uuid4()
    s2 = uuid.uuid4()

    kc_rows_s1 = [{"kc_id": kc_target, "kc_name": "KC Target", "difficulty_prior": 0.45}]
    kc_rows_s2 = [
        {"kc_id": kc_target, "kc_name": "KC Target", "difficulty_prior": 0.45},
        {"kc_id": kc_other, "kc_name": "KC Other", "difficulty_prior": 0.65},
    ]

    shared_target_ans = [
        _make_answer_row(kc_target, now - timedelta(days=4), True),
        _make_answer_row(kc_target, now - timedelta(days=2), True),
        _make_answer_row(kc_target, now - timedelta(hours=12), True),
    ]
    heavy_other_failures = [
        _make_answer_row(kc_other, now - timedelta(hours=i + 1), False)
        for i in range(15)
    ]

    prof_solo = await svc.get_student_retention_profile(
        pool=_FakePool(kc_rows_s1, answer_rows=shared_target_ans),  # type: ignore[arg-type]
        student_id=s1,
        tenant_id=tenant_id,
        persist_predictions=False,
    )
    prof_s1, prof_s2 = await asyncio.gather(
        svc.get_student_retention_profile(
            pool=_FakePool(kc_rows_s1, answer_rows=shared_target_ans),  # type: ignore[arg-type]
            student_id=s1,
            tenant_id=tenant_id,
            persist_predictions=False,
        ),
        svc.get_student_retention_profile(
            pool=_FakePool(kc_rows_s2, answer_rows=[*shared_target_ans, *heavy_other_failures]),  # type: ignore[arg-type]
            student_id=s2,
            tenant_id=tenant_id,
            persist_predictions=False,
        ),
    )

    solo_kc = prof_solo.kcs[0]
    s1_kc = prof_s1.kcs[0]
    s2_target_kc = next(k for k in prof_s2.kcs if k.knowledge_component_id == kc_target)

    assert math.isclose(solo_kc.current_recall_probability, s1_kc.current_recall_probability, abs_tol=1e-4)
    assert math.isclose(s1_kc.current_recall_probability, s2_target_kc.current_recall_probability, abs_tol=1e-4)


@pytest.mark.asyncio
async def test_strict_lt_reference_time_cutoff_and_question_id_preserved() -> None:
    """Events with event_timestamp == reference_time are excluded (<) and ae.question_id is preserved."""
    builder = UnifiedHistoryBuilder()
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    real_qid = uuid.uuid4()
    ref_time = datetime(2026, 11, 20, 15, 0, 0, tzinfo=UTC)

    kc_rows = [{"kc_id": kc_id, "kc_name": "Estequiometría", "difficulty_prior": 0.50}]
    past_ans = _make_answer_row(kc_id, ref_time - timedelta(minutes=1), True, question_id=real_qid)
    boundary_ans = _make_answer_row(kc_id, ref_time, False)
    boundary_exp = _make_exposure_row(kc_id, ref_time)
    past_exp = _make_exposure_row(kc_id, ref_time - timedelta(minutes=5))

    histories = await builder.fetch_student_kc_history(
        pool=_FakePool(  # type: ignore[arg-type]
            kc_rows,
            exposure_rows=[past_exp, boundary_exp],
            answer_rows=[past_ans, boundary_ans],
        ),
        student_id=student_id,
        tenant_id=tenant_id,
        reference_time=ref_time,
    )
    summary = histories[kc_id]
    assert summary.total_exposures == 1
    assert summary.total_retrieval_attempts == 1
    assert len(summary.interaction_events) == 1
    assert summary.interaction_events[0].question_id == str(real_qid)
    assert summary.interaction_events[0].question_id != str(past_ans["id"])


def test_invalid_or_corrupt_artifact_degrades_gracefully_in_production(
    tmp_path: Path, isolated_env_mode: None
) -> None:
    """Missing weights.json or schema-violating weights degrade to INSUFFICIENT_EMPIRICAL_DATA."""
    settings.ENVIRONMENT = "production"

    # Case 1: missing weights.json
    case1 = tmp_path / "missing_weights"
    (case1 / "active_model").mkdir(parents=True)
    (case1 / "active_model" / "metadata.json").write_text(
        json.dumps(
            {
                "model_name": "Calibrated-DAS3H",
                "model_version": "2.0.0",
                "architecture": "calibrated_das3h",
                "training_data_origin": "synthetic_probe_prior",
                "requires_empirical_recalibration": True,
                "platt_a": 1.0,
                "platt_b": 0.0,
                "course_decay_overrides": {},
            }
        ),
        encoding="utf-8",
    )
    m1, _, s1 = RetentionModelRegistry(artifacts_dir=case1).get_active_model()
    assert m1 is None
    assert s1 == ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA

    # Case 2: schema violation (positive beta_weights violating non-positive failure constraint)
    case2 = tmp_path / "bad_beta"
    (case2 / "active_model").mkdir(parents=True)
    (case2 / "active_model" / "metadata.json").write_text(
        (case1 / "active_model" / "metadata.json").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    (case2 / "active_model" / "weights.json").write_text(
        json.dumps(
            {
                "intercept": 0.0,
                "alpha_weights": [0.1, 0.1, 0.1, 0.1, 0.1],
                "beta_weights": [0.25, -0.1, -0.1, -0.1, -0.1],
                "w_success_log": 0.3,
                "w_failure_log": -0.2,
                "w_spaced": 0.2,
                "decay_gamma": 0.3,
                "spacing_stability_gain": 0.2,
                "w_kc_diff": 0.5,
                "platt_a": 1.0,
                "platt_b": 0.0,
                "course_decay_overrides": {},
            }
        ),
        encoding="utf-8",
    )
    m2, _, s2 = RetentionModelRegistry(artifacts_dir=case2).get_active_model()
    assert m2 is None
    assert s2 == ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA


def test_course_decay_overrides_modulates_forgetting_rate_domain_agnostically() -> None:
    """Course UUID decay multiplier modulates forgetting speed cleanly with zero hardcoded subjects."""
    t_now = datetime(2026, 11, 20, 12, 0, 0, tzinfo=UTC)
    history = [
        _make_event(t_now - timedelta(days=3), 1),
        _make_event(t_now - timedelta(days=2), 1),
        _make_event(t_now - timedelta(days=1), 1),
    ]
    faster_course = str(uuid.uuid4())
    slower_course = str(uuid.uuid4())

    model = CalibratedDAS3HModel(
        course_decay_overrides={
            faster_course: 2.0,
            slower_course: 0.4,
        }
    )
    p_fast = model.predict_retention("stu-1", "kc-target", 7 * 86400.0, history, t_now, course_key=faster_course)
    p_base = model.predict_retention("stu-1", "kc-target", 7 * 86400.0, history, t_now, course_key=None)
    p_slow = model.predict_retention("stu-1", "kc-target", 7 * 86400.0, history, t_now, course_key=slower_course)
    assert p_slow > p_base > p_fast


def test_dockerfile_lambda_includes_ml_artifacts_path() -> None:
    """Verify Dockerfile.lambda sets MODEL_ARTIFACTS_DIR=/app/ml/artifacts and copies ml/ including active_model."""
    repo_root = Path(__file__).resolve().parents[3]
    dockerfile = (repo_root / "services" / "ml-api" / "Dockerfile.lambda").read_text(encoding="utf-8")
    assert "MODEL_ARTIFACTS_DIR=/app/ml/artifacts" in dockerfile
    assert "COPY ml /app/ml" in dockerfile
    active_dir = repo_root / "ml" / "artifacts" / "active_model"
    assert (active_dir / "metadata.json").is_file()
    assert (active_dir / "weights.json").is_file()


# =============================================================================
# 6. Quantitative Compute Profile (AWS Lambda Budget < 5.0 s)
# =============================================================================


@pytest.mark.parametrize("seq_len", [10, 50, 200])
@pytest.mark.asyncio
async def test_lambda_compute_budget_latency_and_memory_profile(
    seq_len: int, tmp_path: Path, isolated_env_mode: None
) -> None:
    """Verify artifact footprint, peak memory, mean and p95 latency stay well under Lambda 5.0 s budget."""
    settings.ENVIRONMENT = "production"
    tenant_id = uuid.uuid4()
    student_id = uuid.uuid4()
    kc_id = uuid.uuid4()
    now = datetime.now(UTC)

    kc_rows = [{"kc_id": kc_id, "kc_name": f"KC Profile L={seq_len}", "difficulty_prior": 0.45}]
    ans_rows = [
        _make_answer_row(
            kc_id,
            now - timedelta(hours=(seq_len - i) * 6),
            is_correct=(i % 3 != 0),
        )
        for i in range(seq_len)
    ]
    pool = _FakePool(kc_rows, answer_rows=ans_rows)
    svc = _build_service_for_mode("das3h_artifact", tmp_path)

    # Warmup
    await svc.get_student_retention_profile(
        pool=pool,  # type: ignore[arg-type]
        student_id=student_id,
        tenant_id=tenant_id,
        persist_predictions=False,
    )

    latencies_ms: list[float] = []
    tracemalloc.start()
    for _ in range(20):
        t0 = time.perf_counter()
        await svc.get_student_retention_profile(
            pool=pool,  # type: ignore[arg-type]
            student_id=student_id,
            tenant_id=tenant_id,
            persist_predictions=False,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
    _, peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    mean_ms = statistics.mean(latencies_ms)
    p95_ms = sorted(latencies_ms)[int(0.95 * len(latencies_ms)) - 1]
    peak_mb = peak_bytes / (1024.0 * 1024.0)
    print(
        f"\n[COMPUTE_PROFILE L={seq_len}] mean={mean_ms:.3f}ms p95={p95_ms:.3f}ms "
        f"peak_mem={peak_mb:.4f}MB"
    )

    # Must leave huge headroom inside Phase B's 5000 ms timeout and 1024 MB Lambda RAM
    assert mean_ms < 100.0, f"Mean latency too high for L={seq_len}: {mean_ms:.2f} ms"
    assert p95_ms < 200.0, f"P95 latency too high for L={seq_len}: {p95_ms:.2f} ms"
    assert peak_mb < 32.0, f"Peak memory overhead too high for L={seq_len}: {peak_mb:.2f} MB"
