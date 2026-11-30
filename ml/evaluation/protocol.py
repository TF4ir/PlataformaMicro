"""Leakage-free walk-forward evaluation protocol with dt=0 batch masking and horizon/cold-start stratification."""

from __future__ import annotations

import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import numpy as np

from ml.evaluation.data_loader import EvalInteraction
from ml.evaluation.metrics import (
    MetricSummary,
    compute_classification_calibration_metrics,
)


class OfflineRetentionEvaluatorModel(Protocol):
    """Unified interface for offline walk-forward benchmark models."""

    name: str
    supports_time_decay: bool

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        """Fit population/KC parameters strictly on training/calibration splits."""

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        """Predict P(correct=1) at `target_time` using ONLY strictly prior events."""

    def parameter_size_bytes(self) -> int:
        """Return serialized parameter footprint in bytes."""


@dataclass(frozen=True)
class WalkForwardPrediction:
    """Single leakage-free test observation and model prediction."""

    y_true: int
    y_prob: float
    horizon_bin: str  # "first_interaction" | "next_response" | "next_session" | "delayed_retention"
    cold_start_bin: str  # "1-5" | "6-20" | ">20"
    delta_hours: float | None


def split_students_disjoint(
    events: list[EvalInteraction],
    seed: int,
    train_frac: float = 0.60,
    cal_frac: float = 0.15,
) -> tuple[list[EvalInteraction], list[EvalInteraction], list[EvalInteraction]]:
    """Split students disjointly into train / calibration / test cohorts."""
    students = sorted({e.student_id_pseudo for e in events})
    rng = np.random.default_rng(seed)
    perm = list(rng.permutation(students))

    n = len(perm)
    n_train = max(1, round(n * train_frac))
    n_cal = max(1, round(n * cal_frac))
    if n_train + n_cal >= n:
        n_train = max(1, n - 2)
        n_cal = 1

    train_ids = set(perm[:n_train])
    cal_ids = set(perm[n_train : n_train + n_cal])
    test_ids = set(perm[n_train + n_cal :])

    train_ev = [e for e in events if e.student_id_pseudo in train_ids]
    cal_ev = [e for e in events if e.student_id_pseudo in cal_ids]
    test_ev = [e for e in events if e.student_id_pseudo in test_ids]
    return train_ev, cal_ev, test_ev


def classify_horizon_bin(delta_hours: float | None) -> str:
    """Classify elapsed interval since last interaction on the same KC."""
    if delta_hours is None:
        return "first_interaction"
    if delta_hours < 12.0:
        return "next_response"
    if delta_hours < 168.0:
        return "next_session"
    return "delayed_retention"


def classify_cold_start_bin(prior_kc_count: int) -> str:
    """Stratify by interaction index (prior_count + 1)."""
    interaction_idx = prior_kc_count + 1
    if interaction_idx <= 5:
        return "1-5"
    if interaction_idx <= 20:
        return "6-20"
    return ">20"


def evaluate_walk_forward(
    model: OfflineRetentionEvaluatorModel,
    train_events: list[EvalInteraction],
    cal_events: list[EvalInteraction],
    test_events: list[EvalInteraction],
) -> tuple[list[WalkForwardPrediction], float, float]:
    """Run strict chronological walk-forward evaluation with dt=0 batch masking.

    Returns:
        (predictions, train_time_ms, infer_time_ms)
    """
    t0 = time.perf_counter()
    model.fit_population(train_events, cal_events)
    train_time_ms = (time.perf_counter() - t0) * 1000.0

    # Group test events by student, strictly chronological
    by_student: dict[str, list[EvalInteraction]] = defaultdict(list)
    for ev in test_events:
        by_student[ev.student_id_pseudo].append(ev)

    predictions: list[WalkForwardPrediction] = []
    infer_start = time.perf_counter()

    for s_id, s_events in by_student.items():
        s_events.sort(key=lambda e: (e.timestamp, e.question_id, e.kc_id))
        prior_student_history: list[EvalInteraction] = []
        prior_by_kc: dict[str, list[EvalInteraction]] = defaultdict(list)

        # Batch identical timestamps (dt = 0) / intra-question multi-KC rows together
        # so NO event in a simultaneous batch leaks into another event of the same batch.
        i = 0
        n = len(s_events)
        while i < n:
            batch_ts = s_events[i].timestamp
            j = i + 1
            while j < n and s_events[j].timestamp == batch_ts:
                j += 1
            batch = s_events[i:j]

            # 1. Predict all items in the simultaneous batch using ONLY strictly prior history
            for ev in batch:
                kc_hist = prior_by_kc[ev.kc_id]
                delta_hours: float | None = None
                if kc_hist:
                    delta_hours = max(
                        0.0, (ev.timestamp - kc_hist[-1].timestamp).total_seconds() / 3600.0
                    )

                p_hat = model.predict_next(
                    student_id=s_id,
                    kc_id=ev.kc_id,
                    kc_difficulty_prior=ev.kc_difficulty_prior,
                    target_time=ev.timestamp,
                    prior_kc_history=kc_hist,
                    prior_student_history=prior_student_history,
                )
                p_hat = float(min(0.999, max(0.001, p_hat)))

                predictions.append(
                    WalkForwardPrediction(
                        y_true=ev.correct,
                        y_prob=p_hat,
                        horizon_bin=classify_horizon_bin(delta_hours),
                        cold_start_bin=classify_cold_start_bin(len(kc_hist)),
                        delta_hours=delta_hours,
                    )
                )

            # 2. Commit the entire batch to history only AFTER all batch predictions
            for ev in batch:
                prior_student_history.append(ev)
                prior_by_kc[ev.kc_id].append(ev)
            i = j

    infer_time_ms = (time.perf_counter() - infer_start) * 1000.0
    return predictions, train_time_ms, infer_time_ms


def summarize_predictions_by_slice(
    preds: list[WalkForwardPrediction],
) -> dict[str, MetricSummary]:
    """Compute overall, horizon-stratified, and cold-start-stratified metric summaries."""
    slices: dict[str, list[WalkForwardPrediction]] = {
        "overall": preds,
        "horizon:next_response": [p for p in preds if p.horizon_bin == "next_response"],
        "horizon:next_session": [p for p in preds if p.horizon_bin == "next_session"],
        "horizon:delayed_retention": [p for p in preds if p.horizon_bin == "delayed_retention"],
        "cold_start:1-5": [p for p in preds if p.cold_start_bin == "1-5"],
        "cold_start:6-20": [p for p in preds if p.cold_start_bin == "6-20"],
        "cold_start:>20": [p for p in preds if p.cold_start_bin == ">20"],
    }

    out: dict[str, MetricSummary] = {}
    for name, items in slices.items():
        if not items:
            continue
        out[name] = compute_classification_calibration_metrics(
            [p.y_true for p in items],
            [p.y_prob for p in items],
        )
    return out
