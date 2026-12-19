"""Unit tests for Phase 1 thesis statistical evaluation suite (HE1, HE2, HE3)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest

from ml.evaluation.data_loader import EvalInteraction
from ml.evaluation.models import (
    BaselineStandardBKT,
    BaselineStandardPFA,
    CalibratedDAS3HModel,
)
from ml.evaluation.run_thesis_evaluation import main as run_cli
from ml.evaluation.thesis_stats import (
    compare_groups_statistical,
    delong_roc_test,
    evaluate_he2_retention_loss,
    evaluate_he3_relearning_effort,
    student_group_kfold_cv,
)


def test_delong_identical_and_separable_scores() -> None:
    rng = np.random.default_rng(7)
    y = np.array([0] * 40 + [1] * 40)
    scores_same = rng.uniform(0.0, 1.0, size=80)

    identical = delong_roc_test(y, scores_same, scores_same, model_a="A", model_b="B")
    assert identical.auc_diff == pytest.approx(0.0, abs=1e-12)
    assert identical.p_value == pytest.approx(1.0, abs=1e-12)

    good = np.clip(0.35 + 0.45 * y + rng.normal(0.0, 0.22, size=80), 0.01, 0.99)
    weak = np.clip(0.50 + rng.normal(0.0, 0.25, size=80), 0.01, 0.99)
    res_ab = delong_roc_test(y, good, weak, model_a="good", model_b="weak")
    res_ba = delong_roc_test(y, weak, good, model_a="weak", model_b="good")

    assert res_ab.auc_a > res_ab.auc_b
    assert res_ab.se_diff > 0.0
    assert res_ab.p_value < 0.01
    assert res_ab.auc_diff == pytest.approx(-res_ba.auc_diff)
    assert res_ab.p_value == pytest.approx(res_ba.p_value)


def test_student_group_kfold_cv_and_zero_leakage() -> None:
    rng = np.random.default_rng(42)
    base_ts = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)
    events: list[EvalInteraction] = []
    for s in range(15):
        sid = f"pseudo-{s:03d}"
        base_ability = 0.25 + 0.5 * (s / 14.0)
        for t in range(10):
            kc = f"kc-{t % 3}"
            p = min(0.95, max(0.05, base_ability + 0.03 * t))
            events.append(
                EvalInteraction(
                    student_id_pseudo=sid,
                    question_id=f"q-{kc}-{t}",
                    kc_id=kc,
                    correct=int(rng.random() < p),
                    timestamp=base_ts + timedelta(days=t),
                )
            )

    report = student_group_kfold_cv(
        events,
        {
            "Calibrated-DAS3H": lambda: CalibratedDAS3HModel(),
            "Standard-PFA": lambda: BaselineStandardPFA(),
            "Standard-BKT": lambda: BaselineStandardBKT(),
        },
        n_splits=5,
        seed=42,
        reference_model_name="Calibrated-DAS3H",
    )
    assert report.n_splits == 5
    assert report.zero_student_leakage_verified is True
    assert len(report.models["Calibrated-DAS3H"].fold_summaries) == 5
    assert len(report.delong_comparisons) == 2


def test_compare_groups_he2_he3_and_cli(tmp_path: Path) -> None:
    ge_loss = [5.0, 8.0, 6.0, 10.0, 7.0, 9.0, 4.0, 8.5, 7.5, 6.5]
    gc_loss = [22.0, 25.0, 19.0, 28.0, 24.0, 26.0, 21.0, 27.0, 23.0, 20.0]

    cmp_res = compare_groups_statistical(ge_loss, gc_loss, "abs_loss", lower_is_better=True)
    assert cmp_res.low_sample_warning is True
    assert cmp_res.shapiro_ge_p is not None
    assert cmp_res.shapiro_gc_p is not None
    assert cmp_res.t_p_value is not None and cmp_res.t_p_value < 0.001
    assert cmp_res.cohens_d is not None and cmp_res.cohens_d < -1.0
    assert cmp_res.hedges_g is not None
    assert cmp_res.mann_whitney_p is not None and cmp_res.mann_whitney_p < 0.001
    assert cmp_res.rosenthal_r is not None and cmp_res.rosenthal_r > 0.5

    rows = []
    for i, (gl, cl) in enumerate(zip(ge_loss, gc_loss, strict=True)):
        rows.append(
            {
                "student_id_pseudo": f"ge-{i}",
                "study_condition": "experimental",
                "diagnostic_score_o0": 50.0,
                "immediate_score_o1": 90.0,
                "delayed_score_o2": 90.0 - gl,
                "absolute_retention_loss": gl,
                "relative_retention_loss": round((gl / 90.0) * 100.0, 2),
                "relearning_attempts_to_criterion": 1 if i % 2 == 0 else 2,
                "relearning_seconds_to_criterion": 90.0 + i * 5.0,
            }
        )
        rows.append(
            {
                "student_id_pseudo": f"gc-{i}",
                "study_condition": "control_no_platform",
                "diagnostic_score_o0": 48.0,
                "immediate_score_o1": 89.0,
                "delayed_score_o2": 89.0 - cl,
                "absolute_retention_loss": cl,
                "relative_retention_loss": round((cl / 89.0) * 100.0, 2),
                "relearning_attempts_to_criterion": 3 if i % 2 == 0 else 4,
                "relearning_seconds_to_criterion": 220.0 + i * 10.0,
            }
        )

    he2 = evaluate_he2_retention_loss(rows)
    he3 = evaluate_he3_relearning_effort(rows)
    assert he2["hypothesis"] == "HE2"
    assert he3["relative_time_savings_percent"] > 0.0
    assert he3["relative_attempts_savings_percent"] > 0.0

    ret_file = tmp_path / "retention_summary.json"
    ret_file.write_text(json.dumps({"rows": rows}), encoding="utf-8")
    out_dir = tmp_path / "out"
    exit_code = run_cli(["--retention-summary", str(ret_file), "--output-dir", str(out_dir)])
    assert exit_code == 0
    assert (out_dir / "thesis_evaluation_report.json").exists()
    assert (out_dir / "thesis_evaluation_report.md").exists()
    md = (out_dir / "thesis_evaluation_report.md").read_text(encoding="utf-8")
    assert "HE2" in md and "HE3" in md
