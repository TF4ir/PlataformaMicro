"""Unit and leakage-prevention tests for `ml/evaluation/` offline benchmark pipeline."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

from ml.evaluation.data_loader import load_public_kt_dataset
from ml.evaluation.models import CalibratedDAS3HModel
from ml.evaluation.protocol import (
    evaluate_walk_forward,
    split_students_disjoint,
    summarize_predictions_by_slice,
)
from ml.evaluation.run_benchmark import run_offline_benchmark
from ml.evaluation.synthetic_probe import generate_longitudinal_synthetic_probe


def test_public_kt_csv_loader_pseudonymizes_and_expands_multi_kc(tmp_path: Path) -> None:
    csv_path = tmp_path / "public_sample.csv"
    csv_path.write_text(
        "student_id,question_id,kc_id,correct,timestamp\n"
        "real_name_123,q1,kcA;kcB,1,2026-10-01T10:00:00Z\n"
        "real_name_123,q2,kcA,0,2026-10-08T10:00:00Z\n",
        encoding="utf-8",
    )
    events = load_public_kt_dataset(csv_path)
    assert len(events) == 3
    assert all(e.student_id_pseudo.startswith("pseudo-") for e in events)
    assert all("real_name_123" not in e.student_id_pseudo for e in events)
    assert {e.kc_id for e in events} == {"kcA", "kcB"}


def test_walk_forward_simultaneous_batch_dt0_prevents_intra_batch_leakage() -> None:
    events = generate_longitudinal_synthetic_probe(seed=42, n_students=10, n_kcs=4)
    train_ev, cal_ev, test_ev = split_students_disjoint(events, seed=42)

    train_students = {e.student_id_pseudo for e in train_ev}
    cal_students = {e.student_id_pseudo for e in cal_ev}
    test_students = {e.student_id_pseudo for e in test_ev}
    assert train_students.isdisjoint(cal_students)
    assert train_students.isdisjoint(test_students)
    assert cal_students.isdisjoint(test_students)

    # Probe a model directly on two simultaneous events (dt=0) on the same student/KC
    class _HistoryRecorder:
        name = "Recorder"
        supports_time_decay = False

        def __init__(self) -> None:
            self.seen_lengths: list[int] = []

        def fit_population(self, train_events, cal_events=None) -> None:
            return None

        def predict_next(
            self,
            student_id: str,
            kc_id: str,
            kc_difficulty_prior: float,
            target_time: datetime,
            prior_kc_history,
            prior_student_history,
        ) -> float:
            self.seen_lengths.append(len(prior_student_history))
            return 0.5

        def parameter_size_bytes(self) -> int:
            return 1

    ts0 = datetime(2026, 10, 1, 9, 0, tzinfo=UTC)
    ts1 = ts0 + timedelta(days=1)
    from ml.evaluation.data_loader import EvalInteraction

    test_seq = [
        EvalInteraction("s1", "q1", "kc1", 1, ts0),
        EvalInteraction("s1", "q2", "kc1", 0, ts1),
        EvalInteraction("s1", "q3", "kc2", 1, ts1),  # simultaneous with q2!
    ]
    rec = _HistoryRecorder()
    preds, _, _ = evaluate_walk_forward(rec, [], [], test_seq)
    assert len(preds) == 3
    # Both q2 and q3 at ts1 must observe strictly len == 1 (only ts0), never each other!
    assert rec.seen_lengths == [0, 1, 1]


def test_offline_benchmark_smoke_produces_all_horizons_and_cold_start_strata() -> None:
    report = run_offline_benchmark(seeds=[42], n_students=25, n_kcs=6)
    assert report["metadata"]["data_origin"] == "synthetic_probe"
    summary = report["summary"]
    assert "Prod-Fallback-Current" in summary
    assert "Calibrated-DAS3H" in summary
    assert "HiTSKT-InverseCurve" in summary

    das_slices = summary["Calibrated-DAS3H"]["slices"]
    for key in (
        "overall",
        "horizon:next_response",
        "horizon:next_session",
        "horizon:delayed_retention",
        "cold_start:1-5",
        "cold_start:6-20",
        "cold_start:>20",
    ):
        assert key in das_slices
        assert das_slices[key]["roc_auc"]["mean"] > 0.5


def test_calibrated_das3h_slice_summary_bounded() -> None:
    events = generate_longitudinal_synthetic_probe(seed=101, n_students=15, n_kcs=5)
    train_ev, cal_ev, test_ev = split_students_disjoint(events, seed=101)
    model = CalibratedDAS3HModel()
    preds, _, _ = evaluate_walk_forward(model, train_ev, cal_ev, test_ev)
    slices = summarize_predictions_by_slice(preds)
    assert 0.0 <= slices["overall"].ece <= 1.0
    assert 0.0 <= slices["overall"].brier_score <= 1.0
    assert 0.0 <= slices["overall"].specificity <= 1.0
