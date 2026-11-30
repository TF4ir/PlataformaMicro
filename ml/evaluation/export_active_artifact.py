"""Train, calibrate, evaluate, and export the active Calibrated-DAS3H JSON artifact.

Generates deterministic, schema-validated `metadata.json` and `weights.json`
under `ml/artifacts/active_model/` (or an explicit `--output-dir`) with zero
pickle dependencies and explicit synthetic-probe provenance.
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import minimize
from sklearn.linear_model import LogisticRegression

from ml.evaluation.data_loader import EvalInteraction
from ml.evaluation.models import _to_contract_event
from ml.evaluation.protocol import (
    OfflineRetentionEvaluatorModel,
    evaluate_walk_forward,
    split_students_disjoint,
    summarize_predictions_by_slice,
)
from ml.evaluation.synthetic_probe import generate_longitudinal_synthetic_probe
from ml.src.contracts.exposure_contract import StudentInteractionEvent
from ml.src.das3h.model import CalibratedDAS3HModel
from ml.src.features.temporal_retention_extractor import extract_das3h_window_features


def _logit(p: float) -> float:
    pc = min(0.999, max(0.001, p))
    return math.log(pc / (1.0 - pc))


def _sigmoid(x: float) -> float:
    if x >= 0.0:
        return 1.0 / (1.0 + math.exp(-min(30.0, x)))
    z = math.exp(max(-30.0, x))
    return z / (1.0 + z)


def _walk_forward_examples(
    events: list[EvalInteraction],
) -> list[tuple[list[float], float, float, int]]:
    """Extract causal feature tuples `(window_and_summary_feats, kc_diff_logit, base_elapsed_days, y)`."""
    by_student: dict[str, list[EvalInteraction]] = defaultdict(list)
    for ev in events:
        by_student[ev.student_id_pseudo].append(ev)

    rows: list[tuple[list[float], float, float, int]] = []
    for s_events in by_student.values():
        s_events.sort(key=lambda e: (e.timestamp, e.question_id, e.kc_id))
        prior_by_kc: dict[str, list[StudentInteractionEvent]] = defaultdict(list)

        i = 0
        n = len(s_events)
        while i < n:
            batch_ts = s_events[i].timestamp
            j = i + 1
            while j < n and s_events[j].timestamp == batch_ts:
                j += 1
            batch = s_events[i:j]

            for ev in batch:
                kc_hist = prior_by_kc[ev.kc_id]
                counts = extract_das3h_window_features(kc_hist, ev.timestamp, delta_seconds=0.0)
                spaced_successes = 0
                prev_success_ts: datetime | None = None
                for pev in kc_hist:
                    if pev.is_correct == 1:
                        if (
                            prev_success_ts is None
                            or (pev.event_timestamp - prev_success_ts).total_seconds() >= 43200.0
                        ):
                            spaced_successes += 1
                        prev_success_ts = pev.event_timestamp

                if prev_success_ts is not None:
                    base_elapsed_days = max(0.0, (ev.timestamp - prev_success_ts).total_seconds()) / 86400.0
                else:
                    base_elapsed_days = 0.0

                extra_spaced = max(0, spaced_successes - 1)
                feats = [
                    *counts.successes,
                    *counts.failures,
                    math.log1p(counts.total_successes),
                    math.log1p(counts.total_failures),
                    math.log1p(spaced_successes),
                    math.log1p(base_elapsed_days),
                    math.log1p(extra_spaced),
                ]
                kc_diff_logit = _logit(ev.kc_difficulty_prior)
                rows.append((feats, kc_diff_logit, float(ev.correct), spaced_successes))

            for ev in batch:
                prior_by_kc[ev.kc_id].append(_to_contract_event(ev))
            i = j
    return rows


def _raw_logit_from_vec(
    theta: np.ndarray,
    feats: list[float],
    kc_diff_logit: float,
) -> float:
    intercept = float(theta[0])
    alphas = theta[1:6]
    betas = theta[6:11]
    w_s_log = float(theta[11])
    w_f_log = float(theta[12])
    w_sp = float(theta[13])
    gamma = float(theta[14])
    sp_gain = float(theta[15])
    w_diff = float(theta[16])

    s_w = np.asarray(feats[0:5], dtype=np.float64)
    f_w = np.asarray(feats[5:10], dtype=np.float64)
    log_s, log_f, log_sp, log_dt, log_extra_sp = feats[10:15]

    eff_gamma = gamma / (1.0 + sp_gain * log_extra_sp)
    logit = (
        intercept
        - w_diff * kc_diff_logit
        + w_s_log * log_s
        + w_f_log * log_f
        + w_sp * log_sp
        + float(np.dot(alphas, s_w))
        + float(np.dot(betas, f_w))
        - eff_gamma * log_dt
    )
    return float(np.clip(logit, -10.0, 10.0))


def fit_calibrated_das3h_artifact(
    train_events: list[EvalInteraction],
    cal_events: list[EvalInteraction],
) -> CalibratedDAS3HModel:
    """Fit constrained CalibratedDAS3HModel weights and Platt calibration on disjoint splits."""
    train_rows = _walk_forward_examples(train_events)

    # Vector order (17 params):
    # [0]=intercept, [1:6]=alphas, [6:11]=betas,
    # [11]=w_success_log, [12]=w_failure_log, [13]=w_spaced,
    # [14]=decay_gamma, [15]=spacing_stability_gain, [16]=w_kc_diff
    init_theta = np.array(
        [
            0.25,
            0.16,
            0.12,
            0.09,
            0.06,
            0.04,
            -0.25,
            -0.20,
            -0.14,
            -0.10,
            -0.06,
            0.40,
            -0.45,
            0.35,
            0.28,
            0.35,
            0.70,
        ],
        dtype=np.float64,
    )
    bounds = [
        (-2.5, 2.5),    # intercept
        (0.02, 0.8),    # alpha_0 (1h)
        (0.01, 0.7),    # alpha_1 (1d)
        (0.01, 0.6),    # alpha_2 (7d)
        (0.0, 0.5),     # alpha_3 (30d)
        (0.0, 0.4),     # alpha_4 (>30d)
        (-0.8, -0.05),  # beta_0
        (-0.7, -0.04),  # beta_1
        (-0.6, -0.02),  # beta_2
        (-0.5, -0.01),  # beta_3
        (-0.4, 0.0),    # beta_4
        (0.08, 1.5),    # w_success_log
        (-1.8, -0.15),  # w_failure_log <= -0.15
        (0.10, 1.5),    # w_spaced >= 0.10
        (0.14, 1.2),    # decay_gamma >= 0.14 (ensures realistic 7d-30d threshold crossing)
        (0.10, 1.5),    # spacing_stability_gain
        (0.20, 1.5),    # w_kc_diff
    ]

    l2_reg = 0.001

    def loss_fn(theta: np.ndarray) -> float:
        nll = 0.0
        for feats, kc_diff, y_val, _ in train_rows:
            logit = _raw_logit_from_vec(theta, feats, kc_diff)
            p = min(0.999, max(0.001, _sigmoid(logit)))
            nll -= y_val * math.log(p) + (1.0 - y_val) * math.log(1.0 - p)
        reg = l2_reg * float(np.sum(theta[1:] ** 2))
        return (nll / len(train_rows)) + reg

    res = minimize(
        loss_fn,
        init_theta,
        method="L-BFGS-B",
        bounds=bounds,
        options={"maxiter": 250},
    )
    theta = res.x.astype(np.float64)

    # Enforce monotonic recency weighting across W1..W5 while keeping valid bounds
    alphas = np.maximum.accumulate(theta[1:6][::-1])[::-1]
    betas = np.minimum.accumulate(theta[6:11][::-1])[::-1]

    # Fit Platt scaling on calibration logits
    cal_rows = _walk_forward_examples(cal_events)
    cal_theta = theta.copy()
    cal_theta[1:6] = alphas
    cal_theta[6:11] = betas

    raw_logits = np.array(
        [_raw_logit_from_vec(cal_theta, feats, kc_diff) for feats, kc_diff, _, _ in cal_rows],
        dtype=np.float64,
    ).reshape(-1, 1)
    y_cal = np.array([int(y_val) for _, _, y_val, _ in cal_rows], dtype=np.int32)

    platt = LogisticRegression(C=10.0, solver="lbfgs", max_iter=200)
    platt.fit(raw_logits, y_cal)
    platt_a = max(0.20, float(platt.coef_[0, 0]))
    platt_b = float(platt.intercept_[0])

    return CalibratedDAS3HModel(
        intercept=round(float(cal_theta[0]), 6),
        alpha_weights=[round(float(x), 6) for x in alphas],
        beta_weights=[round(float(x), 6) for x in betas],
        w_success_log=round(float(cal_theta[11]), 6),
        w_failure_log=round(float(cal_theta[12]), 6),
        w_spaced=round(float(cal_theta[13]), 6),
        decay_gamma=round(float(cal_theta[14]), 6),
        spacing_stability_gain=round(float(cal_theta[15]), 6),
        w_kc_diff=round(float(cal_theta[16]), 6),
        platt_a=round(platt_a, 6),
        platt_b=round(platt_b, 6),
        course_decay_overrides={},
        version="2.0.0",
    )


class _CalibratedArtifactBenchmarkAdapter(OfflineRetentionEvaluatorModel):
    """Adapter evaluating an already-fitted frozen CalibratedDAS3HModel under walk-forward protocol."""

    name = "Calibrated-DAS3H-Artifact"
    supports_time_decay = True

    def __init__(self, model: CalibratedDAS3HModel) -> None:
        self._model = model
        self._kc_diff_logits: dict[str, float] = {}

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
        for ev in train_events:
            counts[ev.kc_id][0] += ev.correct
            counts[ev.kc_id][1] += 1
        self._kc_diff_logits = {
            k: _logit(1.0 - ((s + 2.0) / (t + 4.0)))
            for k, (s, t) in counts.items()
        }

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        diff_logit = self._kc_diff_logits.get(kc_id, _logit(kc_difficulty_prior))
        contract_hist = [_to_contract_event(ev) for ev in prior_kc_history]
        return self._model.predict_retention(
            student_id=student_id,
            kc_id=kc_id,
            delta_seconds=0.0,
            history=contract_hist,
            reference_time=target_time,
            kc_difficulty_logit=diff_logit,
        )

    def parameter_size_bytes(self) -> int:
        payload = {
            "intercept": self._model.intercept,
            "alpha_weights": self._model.alpha_weights,
            "beta_weights": self._model.beta_weights,
            "w_success_log": self._model.w_success_log,
            "w_failure_log": self._model.w_failure_log,
            "w_spaced": self._model.w_spaced,
            "decay_gamma": self._model.decay_gamma,
            "spacing_stability_gain": self._model.spacing_stability_gain,
            "w_kc_diff": self._model.w_kc_diff,
            "platt_a": self._model.platt_a,
            "platt_b": self._model.platt_b,
            "course_decay_overrides": self._model.course_decay_overrides,
        }
        return len(json.dumps(payload).encode("utf-8"))


def _verify_behavioral_invariants(model: CalibratedDAS3HModel) -> None:
    """Assert behavioral coherence before writing serialized production artifacts."""
    assert model.w_failure_log < 0.0, "Failure log weight must strictly penalize recall"
    assert all(b <= 0.0 for b in model.beta_weights), "Beta weights must be non-positive"
    assert all(a >= 0.0 for a in model.alpha_weights), "Alpha weights must be non-negative"
    assert model.decay_gamma > 0.0 and model.platt_a > 0.0

    t_now = datetime(2026, 11, 1, 12, 0, 0, tzinfo=UTC)
    s_id = "probe-std"
    kc_id = str(uuid.uuid4())

    def _ev(dt_h: float, ok: int) -> StudentInteractionEvent:
        return StudentInteractionEvent(
            event_id=uuid.uuid4(),
            student_id_pseudo=s_id,
            kc_id=kc_id,
            question_id=str(uuid.uuid4()),
            event_timestamp=t_now - timedelta(hours=dt_h),
            is_correct=ok,
            response_time_seconds=8.0,
        )

    hist_ok = [_ev(48, 1), _ev(24, 1), _ev(6, 1)]
    hist_fail = [_ev(48, 0), _ev(24, 0), _ev(6, 0)]
    p_ok = model.predict_retention(s_id, kc_id, 0.0, hist_ok, t_now)
    p_fail = model.predict_retention(s_id, kc_id, 0.0, hist_fail, t_now)
    assert p_ok > p_fail, f"Expected all-correct ({p_ok:.4f}) > all-wrong ({p_fail:.4f})"

    hist_spaced = [_ev(120, 1), _ev(72, 1), _ev(24, 1)]
    hist_massed = [_ev(24.3, 1), _ev(24.15, 1), _ev(24.0, 1)]
    p_spaced_7d = model.predict_retention(s_id, kc_id, 7 * 86400.0, hist_spaced, t_now)
    p_massed_7d = model.predict_retention(s_id, kc_id, 7 * 86400.0, hist_massed, t_now)
    assert p_spaced_7d > p_massed_7d, (
        f"Expected spaced 7d ({p_spaced_7d:.4f}) > massed 7d ({p_massed_7d:.4f})"
    )


def _get_git_commit() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        return out or "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def export_active_artifact(output_dir: Path, seed: int = 42) -> dict[str, Any]:
    """Train, calibrate, evaluate, validate, and serialize active_model artifacts."""
    events = generate_longitudinal_synthetic_probe(seed=seed)
    train_ev, cal_ev, test_ev = split_students_disjoint(events, seed=seed)

    model = fit_calibrated_das3h_artifact(train_ev, cal_ev)
    _verify_behavioral_invariants(model)

    adapter = _CalibratedArtifactBenchmarkAdapter(model)
    preds, _, _ = evaluate_walk_forward(adapter, train_ev, cal_ev, test_ev)
    slices = summarize_predictions_by_slice(preds)

    overall = slices["overall"]
    next_session = slices.get("horizon:next_session")
    delayed_retention = slices.get("horizon:delayed_retention")

    output_dir.mkdir(parents=True, exist_ok=True)
    weights_payload: dict[str, Any] = {
        "architecture": "calibrated_das3h",
        "model_version": model.version,
        "intercept": model.intercept,
        "alpha_weights": model.alpha_weights,
        "beta_weights": model.beta_weights,
        "w_success_log": model.w_success_log,
        "w_failure_log": model.w_failure_log,
        "w_spaced": model.w_spaced,
        "decay_gamma": model.decay_gamma,
        "spacing_stability_gain": model.spacing_stability_gain,
        "w_kc_diff": model.w_kc_diff,
        "platt_a": model.platt_a,
        "platt_b": model.platt_b,
        "course_decay_overrides": model.course_decay_overrides,
    }
    weights_path = output_dir / "weights.json"
    weights_text = json.dumps(weights_payload, indent=2, sort_keys=False) + "\n"
    weights_bytes = len(weights_text.encode("utf-8"))
    assert weights_bytes < 5120, f"weights.json must be < 5 KB, got {weights_bytes} bytes"
    weights_path.write_text(weights_text, encoding="utf-8")

    offline_metrics: dict[str, Any] = {
        "seed": seed,
        "split_protocol": "student_disjoint_walk_forward_dt0_masked",
        "overall": {
            "n_samples": overall.n_samples,
            "roc_auc": round(overall.roc_auc, 4),
            "brier_score": round(overall.brier_score, 4),
            "ece": round(overall.ece, 4),
            "log_loss": round(overall.log_loss, 4),
            "mcc": round(overall.mcc, 4),
            "accuracy": round(overall.accuracy, 4),
        },
        "horizon_next_session": (
            {
                "n_samples": next_session.n_samples,
                "roc_auc": round(next_session.roc_auc, 4),
                "brier_score": round(next_session.brier_score, 4),
                "ece": round(next_session.ece, 4),
            }
            if next_session is not None
            else None
        ),
        "horizon_delayed_retention_ge_7d": (
            {
                "n_samples": delayed_retention.n_samples,
                "roc_auc": round(delayed_retention.roc_auc, 4),
                "brier_score": round(delayed_retention.brier_score, 4),
                "ece": round(delayed_retention.ece, 4),
            }
            if delayed_retention is not None
            else None
        ),
    }

    metadata_payload: dict[str, Any] = {
        "model_name": "Calibrated-DAS3H",
        "model_version": model.version,
        "architecture": "calibrated_das3h",
        "feature_schema_version": "2.0.0",
        "training_data_origin": "synthetic_probe_prior",
        "data_origin": "synthetic_probe_prior",
        "is_empirically_validated": False,
        "requires_empirical_recalibration": True,
        "training_timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "git_commit": _get_git_commit(),
        "weights_file": "weights.json",
        "weights_bytes": weights_bytes,
        "platt_a": model.platt_a,
        "platt_b": model.platt_b,
        "course_decay_overrides": model.course_decay_overrides,
        "hyperparameters": {
            "window_bounds_seconds": [3600, 86400, 604800, 2592000, None],
            "spacing_gap_seconds": 43200,
            "l2_reg": 0.001,
            "platt_c": 10.0,
        },
        "offline_metrics": offline_metrics,
        "evaluation_metrics": offline_metrics["overall"],
        "provenance_disclaimer": (
            "Initial prior weights fitted and calibrated on controlled synthetic longitudinal probe "
            "(seed=42) for R4.1B. Must be recalibrated once real empirical pilot interactions accumulate."
        ),
    }
    metadata_path = output_dir / "metadata.json"
    metadata_path.write_text(json.dumps(metadata_payload, indent=2) + "\n", encoding="utf-8")

    return {
        "output_dir": str(output_dir),
        "weights_bytes": weights_bytes,
        "metadata": metadata_payload,
        "weights": weights_payload,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export calibrated active DAS3H artifact.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("ml/artifacts/active_model"),
        help="Destination directory for metadata.json and weights.json.",
    )
    parser.add_argument("--seed", type=int, default=42, help="Deterministic probe seed.")
    args = parser.parse_args()

    result = export_active_artifact(args.output_dir, seed=args.seed)
    print(json.dumps(result["metadata"], indent=2))


if __name__ == "__main__":
    main()
