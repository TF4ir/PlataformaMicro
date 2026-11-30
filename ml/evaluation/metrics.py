"""Evaluation metrics for discrimination, calibration, error detection, and compute efficiency."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from ml.src.evaluation.retention_metrics import (
    auc_roc,
    brier_score,
    expected_calibration_error,
    log_loss,
)


@dataclass(frozen=True)
class MetricSummary:
    """Complete metric bundle for one evaluation slice."""

    n_samples: int
    positive_rate: float
    roc_auc: float
    mcc: float
    accuracy: float
    f1: float
    specificity: float
    brier_score: float
    ece: float
    log_loss: float


def compute_classification_calibration_metrics(
    y_true: Sequence[int],
    y_prob: Sequence[float],
    threshold: float = 0.5,
    n_bins: int = 10,
) -> MetricSummary:
    """Compute discrimination, calibration, and error-detection (specificity) metrics."""
    if not y_true or len(y_true) != len(y_prob):
        raise ValueError("y_true and y_prob must be non-empty and equal length.")

    yt = np.asarray(y_true, dtype=np.int32)
    yp = np.clip(np.asarray(y_prob, dtype=np.float64), 1e-6, 1.0 - 1e-6)
    pred = (yp >= threshold).astype(np.int32)

    tp = int(np.sum((yt == 1) & (pred == 1)))
    tn = int(np.sum((yt == 0) & (pred == 0)))
    fp = int(np.sum((yt == 0) & (pred == 1)))
    fn = int(np.sum((yt == 1) & (pred == 0)))

    total = len(yt)
    acc = (tp + tn) / total
    prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    specificity = tn / (tn + fp) if (tn + fp) > 0 else 0.0

    mcc_denom = math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn))
    mcc = ((tp * tn) - (fp * fn)) / mcc_denom if mcc_denom > 0 else 0.0

    return MetricSummary(
        n_samples=total,
        positive_rate=round(float(np.mean(yt)), 4),
        roc_auc=round(auc_roc(yt.tolist(), yp.tolist()), 4),
        mcc=round(mcc, 4),
        accuracy=round(acc, 4),
        f1=round(f1, 4),
        specificity=round(specificity, 4),
        brier_score=round(brier_score(yt.tolist(), yp.tolist()), 4),
        ece=round(expected_calibration_error(yt.tolist(), yp.tolist(), n_bins=n_bins), 4),
        log_loss=round(log_loss(yt.tolist(), yp.tolist()), 4),
    )
