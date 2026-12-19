"""Quasi-experimental statistical evaluator for Phase 1 / Chapter V thesis analysis.

Implements:
- HE1: Student-grouped 5-fold cross-validation + paired DeLong ROC test (Sun & Xu 2014)
       + Wilcoxon signed-rank check across folds.
- HE2: Retention loss (O1 - O2, relative loss, O2) and baseline equivalence (O0, O1)
       with Shapiro-Wilk normality, Levene homoscedasticity, Student/Welch t-test +
       Cohen's d / Hedges' g, and Mann-Whitney U + Rosenthal's r.
- HE3: Relearning-to-criterion effort (Nelson savings method: time and attempts to >= 80%).
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from scipy import stats as scipy_stats
from sklearn.model_selection import GroupKFold, StratifiedGroupKFold

from ml.evaluation.data_loader import EvalInteraction
from ml.evaluation.metrics import (
    MetricSummary,
    compute_classification_calibration_metrics,
)
from ml.evaluation.protocol import OfflineRetentionEvaluatorModel, evaluate_walk_forward

CONTROL_CONDITIONS: frozenset[str] = frozenset({"control_no_platform", "control_static"})
EXPERIMENTAL_CONDITION = "experimental"
LOW_SAMPLE_WARNING_THRESHOLD = 15


def _safe_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return None
    if math.isnan(parsed) or math.isinf(parsed):
        return None
    return parsed


def _compute_midranks(x: np.ndarray) -> np.ndarray:
    """Average-tie midranks matching DeLong et al. (1988) / Sun & Xu (2014)."""
    return np.asarray(scipy_stats.rankdata(x, method="average"), dtype=np.float64)


@dataclass(frozen=True)
class DeLongTestResult:
    """Paired DeLong test comparing ROC-AUC of Model A vs Model B."""

    model_a: str
    model_b: str
    n_samples: int
    n_positives: int
    n_negatives: int
    auc_a: float
    auc_b: float
    auc_diff: float
    se_diff: float
    z_stat: float
    p_value: float
    ci_95_low: float
    ci_95_high: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "model_a": self.model_a,
            "model_b": self.model_b,
            "n_samples": self.n_samples,
            "n_positives": self.n_positives,
            "n_negatives": self.n_negatives,
            "auc_a": round(self.auc_a, 6),
            "auc_b": round(self.auc_b, 6),
            "auc_diff": round(self.auc_diff, 6),
            "se_diff": round(self.se_diff, 6),
            "z_stat": round(self.z_stat, 6),
            "p_value": round(self.p_value, 6),
            "ci_95_low": round(self.ci_95_low, 6),
            "ci_95_high": round(self.ci_95_high, 6),
        }


def delong_roc_test(
    y_true: Sequence[int] | np.ndarray,
    y_score_a: Sequence[float] | np.ndarray,
    y_score_b: Sequence[float] | np.ndarray,
    *,
    model_a: str = "model_a",
    model_b: str = "model_b",
) -> DeLongTestResult:
    """Exact paired DeLong (1988) test using fast Sun & Xu (2014) midranks.

    Tests H0: AUC(model_a) == AUC(model_b) on the exact same binary targets y_true.
    """
    y = np.asarray(y_true, dtype=np.int64)
    sa = np.asarray(y_score_a, dtype=np.float64)
    sb = np.asarray(y_score_b, dtype=np.float64)

    if not (y.shape == sa.shape == sb.shape):
        raise ValueError("y_true, y_score_a, and y_score_b must have identical shapes.")

    pos_mask = y == 1
    neg_mask = y == 0
    m = int(np.sum(pos_mask))
    n = int(np.sum(neg_mask))
    if m < 1 or n < 1:
        raise ValueError("DeLong test requires at least one positive and one negative sample.")

    # Stack scores shape (2, N) ordered with positives first
    pos_scores = np.vstack([sa[pos_mask], sb[pos_mask]])
    neg_scores = np.vstack([sa[neg_mask], sb[neg_mask]])
    all_scores = np.concatenate([pos_scores, neg_scores], axis=1)

    k = 2
    tx = np.empty((k, m), dtype=np.float64)
    ty = np.empty((k, n), dtype=np.float64)
    tz = np.empty((k, m + n), dtype=np.float64)

    for r in range(k):
        tx[r] = _compute_midranks(pos_scores[r])
        ty[r] = _compute_midranks(neg_scores[r])
        tz[r] = _compute_midranks(all_scores[r])

    aucs = (tz[:, :m].sum(axis=1) / m - (m + 1.0) / 2.0) / n
    v10 = (tz[:, :m] - tx) / n  # structural components for positives
    v01 = 1.0 - (tz[:, m:] - ty) / m  # structural components for negatives

    sx = np.cov(v10) if m > 1 else np.zeros((k, k), dtype=np.float64)
    sy = np.cov(v01) if n > 1 else np.zeros((k, k), dtype=np.float64)
    cov_matrix = sx / m + sy / n

    auc_a = float(aucs[0])
    auc_b = float(aucs[1])
    diff = auc_a - auc_b
    var_diff = float(cov_matrix[0, 0] + cov_matrix[1, 1] - 2.0 * cov_matrix[0, 1])
    var_diff = max(0.0, var_diff)
    se_diff = math.sqrt(var_diff)

    if se_diff == 0.0:
        z_stat = 0.0
        p_value = 1.0
        ci_low = diff
        ci_high = diff
    else:
        z_stat = diff / se_diff
        p_value = float(2.0 * scipy_stats.norm.sf(abs(z_stat)))
        z_crit = 1.959963984540054
        ci_low = diff - z_crit * se_diff
        ci_high = diff + z_crit * se_diff

    return DeLongTestResult(
        model_a=model_a,
        model_b=model_b,
        n_samples=m + n,
        n_positives=m,
        n_negatives=n,
        auc_a=auc_a,
        auc_b=auc_b,
        auc_diff=diff,
        se_diff=se_diff,
        z_stat=z_stat,
        p_value=p_value,
        ci_95_low=ci_low,
        ci_95_high=ci_high,
    )


@dataclass
class FoldMetricSummary:
    fold: int
    train_students: int
    val_students: int
    n_val_events: int
    metrics: MetricSummary


@dataclass
class ModelCVSummary:
    model_name: str
    fold_summaries: list[FoldMetricSummary]
    oof_metrics: MetricSummary
    auc_mean: float | None
    auc_sd: float | None
    brier_mean: float | None
    brier_sd: float | None
    ece_mean: float | None
    ece_sd: float | None
    oof_y_true: list[int] = field(default_factory=list, repr=False)
    oof_y_prob: list[float] = field(default_factory=list, repr=False)

    def to_dict(self) -> dict[str, Any]:
        return {
            "model_name": self.model_name,
            "oof_metrics": self.oof_metrics.to_dict(),
            "auc_mean": round(self.auc_mean, 6) if self.auc_mean is not None else None,
            "auc_sd": round(self.auc_sd, 6) if self.auc_sd is not None else None,
            "brier_mean": round(self.brier_mean, 6) if self.brier_mean is not None else None,
            "brier_sd": round(self.brier_sd, 6) if self.brier_sd is not None else None,
            "ece_mean": round(self.ece_mean, 6) if self.ece_mean is not None else None,
            "ece_sd": round(self.ece_sd, 6) if self.ece_sd is not None else None,
            "folds": [
                {
                    "fold": fs.fold,
                    "train_students": fs.train_students,
                    "val_students": fs.val_students,
                    "n_val_events": fs.n_val_events,
                    "metrics": fs.metrics.to_dict(),
                }
                for fs in self.fold_summaries
            ],
        }


@dataclass
class HE1CrossValidationReport:
    n_splits: int
    seed: int
    total_students: int
    total_events: int
    models: dict[str, ModelCVSummary]
    delong_comparisons: list[DeLongTestResult]
    wilcoxon_comparisons: list[dict[str, Any]]
    zero_student_leakage_verified: bool = True

    def to_dict(self) -> dict[str, Any]:
        return {
            "n_splits": self.n_splits,
            "seed": self.seed,
            "total_students": self.total_students,
            "total_events": self.total_events,
            "zero_student_leakage_verified": self.zero_student_leakage_verified,
            "models": {k: v.to_dict() for k, v in self.models.items()},
            "delong_comparisons": [c.to_dict() for c in self.delong_comparisons],
            "wilcoxon_comparisons": self.wilcoxon_comparisons,
        }


def _mean_sd(values: Sequence[float | None]) -> tuple[float | None, float | None]:
    valid = [v for v in values if v is not None and not math.isnan(v)]
    if not valid:
        return None, None
    arr = np.asarray(valid, dtype=np.float64)
    mean_v = float(np.mean(arr))
    sd_v = float(np.std(arr, ddof=1)) if len(arr) > 1 else 0.0
    return mean_v, sd_v


def student_group_kfold_cv(
    events: Sequence[EvalInteraction],
    model_factories: dict[str, Callable[[], OfflineRetentionEvaluatorModel]],
    *,
    n_splits: int = 5,
    seed: int = 42,
    reference_model_name: str | None = None,
) -> HE1CrossValidationReport:
    """Run strict student-disjoint K-fold CV using causal walk-forward evaluation."""
    if not events:
        raise ValueError("Cannot execute cross-validation on an empty interaction list.")
    if not model_factories:
        raise ValueError("model_factories must contain at least one model.")

    student_ids = sorted({e.student_id_pseudo for e in events})
    n_students = len(student_ids)
    if n_students < 2:
        raise ValueError("At least 2 distinct students are required for group cross-validation.")

    effective_splits = min(n_splits, n_students)

    # Compute student-level accuracy tertile for balanced stratification when feasible
    student_acc: dict[str, float] = {}
    for sid in student_ids:
        vals = [e.correct for e in events if e.student_id_pseudo == sid]
        student_acc[sid] = float(np.mean(vals)) if vals else 0.5

    accs = np.asarray([student_acc[sid] for sid in student_ids], dtype=np.float64)
    if n_students >= 2 * effective_splits and len(np.unique(accs)) >= 3:
        q1, q2 = np.quantile(accs, [1.0 / 3.0, 2.0 / 3.0])
        strata = np.asarray([0 if a <= q1 else (1 if a <= q2 else 2) for a in accs], dtype=np.int64)
        _, counts = np.unique(strata, return_counts=True)
        use_stratified = int(np.min(counts)) >= effective_splits
    else:
        strata = np.zeros(n_students, dtype=np.int64)
        use_stratified = False

    dummy_x = np.zeros((n_students, 1), dtype=np.float64)
    groups = np.asarray(student_ids)

    if use_stratified:
        splitter = StratifiedGroupKFold(n_splits=effective_splits, shuffle=True, random_state=seed)
        split_iter = list(splitter.split(dummy_x, strata, groups))
    else:
        splitter = GroupKFold(n_splits=effective_splits)
        split_iter = list(splitter.split(dummy_x, strata, groups))

    per_model_folds: dict[str, list[FoldMetricSummary]] = {name: [] for name in model_factories}
    per_model_oof_y: dict[str, list[int]] = {name: [] for name in model_factories}
    per_model_oof_p: dict[str, list[float]] = {name: [] for name in model_factories}

    zero_leakage = True
    for fold_idx, (train_idx, val_idx) in enumerate(split_iter, start=1):
        train_students = {student_ids[int(i)] for i in train_idx}
        val_students = {student_ids[int(i)] for i in val_idx}
        if train_students & val_students:
            zero_leakage = False

        train_student_list = sorted(train_students)
        cal_count = max(1, round(len(train_student_list) * 0.2))
        if len(train_student_list) > cal_count:
            cal_students = set(train_student_list[:cal_count])
            fit_students = set(train_student_list[cal_count:])
        else:
            cal_students = set()
            fit_students = set(train_student_list)

        fit_events = [e for e in events if e.student_id_pseudo in fit_students]
        cal_events = [e for e in events if e.student_id_pseudo in cal_students]
        val_events = [e for e in events if e.student_id_pseudo in val_students]

        for model_name, factory in model_factories.items():
            model = factory()
            records, _, _ = evaluate_walk_forward(
                model,
                fit_events,
                cal_events,
                val_events,
            )
            y_true = [int(r.y_true) for r in records]
            y_prob = [float(r.y_prob) for r in records]

            metrics = compute_classification_calibration_metrics(y_true, y_prob)
            per_model_folds[model_name].append(
                FoldMetricSummary(
                    fold=fold_idx,
                    train_students=len(train_students),
                    val_students=len(val_students),
                    n_val_events=len(records),
                    metrics=metrics,
                )
            )
            per_model_oof_y[model_name].extend(y_true)
            per_model_oof_p[model_name].extend(y_prob)

    model_summaries: dict[str, ModelCVSummary] = {}
    for model_name in model_factories:
        folds = per_model_folds[model_name]
        oof_m = compute_classification_calibration_metrics(
            per_model_oof_y[model_name],
            per_model_oof_p[model_name],
        )
        auc_mean, auc_sd = _mean_sd([f.metrics.roc_auc for f in folds])
        brier_mean, brier_sd = _mean_sd([f.metrics.brier_score for f in folds])
        ece_mean, ece_sd = _mean_sd([f.metrics.ece for f in folds])
        model_summaries[model_name] = ModelCVSummary(
            model_name=model_name,
            fold_summaries=folds,
            oof_metrics=oof_m,
            auc_mean=auc_mean,
            auc_sd=auc_sd,
            brier_mean=brier_mean,
            brier_sd=brier_sd,
            ece_mean=ece_mean,
            ece_sd=ece_sd,
            oof_y_true=per_model_oof_y[model_name],
            oof_y_prob=per_model_oof_p[model_name],
        )

    # Pairwise DeLong and Wilcoxon comparisons against reference model
    model_names = list(model_factories.keys())
    ref_name = reference_model_name if reference_model_name in model_summaries else model_names[0]
    ref_summary = model_summaries[ref_name]

    delong_results: list[DeLongTestResult] = []
    wilcoxon_results: list[dict[str, Any]] = []
    for other_name in model_names:
        if other_name == ref_name:
            continue
        other_summary = model_summaries[other_name]
        y_arr = np.asarray(ref_summary.oof_y_true, dtype=np.int64)
        if len(np.unique(y_arr)) == 2 and len(y_arr) == len(other_summary.oof_y_prob):
            delong_results.append(
                delong_roc_test(
                    y_arr,
                    ref_summary.oof_y_prob,
                    other_summary.oof_y_prob,
                    model_a=ref_name,
                    model_b=other_name,
                )
            )

        aucs_ref = [f.metrics.roc_auc for f in ref_summary.fold_summaries]
        aucs_other = [f.metrics.roc_auc for f in other_summary.fold_summaries]
        paired = [
            (float(a), float(b))
            for a, b in zip(aucs_ref, aucs_other, strict=False)
            if a is not None and b is not None
        ]
        if paired:
            diffs = [a - b for a, b in paired]
            if any(abs(d) > 1e-12 for d in diffs):
                try:
                    w_stat, w_p = scipy_stats.wilcoxon(
                        [a for a, _ in paired],
                        [b for _, b in paired],
                        alternative="two-sided",
                    )
                    wilcoxon_results.append(
                        {
                            "model_a": ref_name,
                            "model_b": other_name,
                            "n_folds": len(paired),
                            "statistic": round(float(w_stat), 6),
                            "p_value": round(float(w_p), 6),
                        }
                    )
                except ValueError:
                    pass

    return HE1CrossValidationReport(
        n_splits=effective_splits,
        seed=seed,
        total_students=n_students,
        total_events=len(events),
        models=model_summaries,
        delong_comparisons=delong_results,
        wilcoxon_comparisons=wilcoxon_results,
        zero_student_leakage_verified=zero_leakage,
    )


@dataclass(frozen=True)
class DescriptiveStats:
    n: int
    mean: float | None
    sd: float | None
    median: float | None
    iqr: float | None
    min_val: float | None
    max_val: float | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "n": self.n,
            "mean": round(self.mean, 4) if self.mean is not None else None,
            "sd": round(self.sd, 4) if self.sd is not None else None,
            "median": round(self.median, 4) if self.median is not None else None,
            "iqr": round(self.iqr, 4) if self.iqr is not None else None,
            "min": round(self.min_val, 4) if self.min_val is not None else None,
            "max": round(self.max_val, 4) if self.max_val is not None else None,
        }


def _describe(values: Sequence[float]) -> DescriptiveStats:
    if not values:
        return DescriptiveStats(0, None, None, None, None, None, None)
    arr = np.asarray(values, dtype=np.float64)
    q25, q75 = np.percentile(arr, [25.0, 75.0])
    return DescriptiveStats(
        n=int(arr.size),
        mean=float(np.mean(arr)),
        sd=float(np.std(arr, ddof=1)) if arr.size > 1 else 0.0,
        median=float(np.median(arr)),
        iqr=float(q75 - q25),
        min_val=float(np.min(arr)),
        max_val=float(np.max(arr)),
    )


def _interpret_cohens_d(d: float | None) -> str | None:
    if d is None:
        return None
    ad = abs(d)
    if ad < 0.2:
        return "negligible"
    if ad < 0.5:
        return "small"
    if ad < 0.8:
        return "medium"
    return "large"


def _interpret_rosenthal_r(r: float | None) -> str | None:
    if r is None:
        return None
    ar = abs(r)
    if ar < 0.1:
        return "negligible"
    if ar < 0.3:
        return "small"
    if ar < 0.5:
        return "medium"
    return "large"


@dataclass(frozen=True)
class GroupComparisonResult:
    metric_name: str
    lower_is_better: bool
    experimental: DescriptiveStats
    control: DescriptiveStats
    low_sample_warning: bool
    shapiro_ge_p: float | None
    shapiro_gc_p: float | None
    levene_p: float | None
    recommended_test: str
    t_stat: float | None
    t_p_value: float | None
    welch_used: bool | None
    cohens_d: float | None
    hedges_g: float | None
    cohens_d_magnitude: str | None
    mann_whitney_u: float | None
    mann_whitney_z: float | None
    mann_whitney_p: float | None
    rosenthal_r: float | None
    rosenthal_r_magnitude: str | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "metric_name": self.metric_name,
            "lower_is_better": self.lower_is_better,
            "experimental": self.experimental.to_dict(),
            "control": self.control.to_dict(),
            "low_sample_warning": self.low_sample_warning,
            "shapiro_ge_p": round(self.shapiro_ge_p, 6) if self.shapiro_ge_p is not None else None,
            "shapiro_gc_p": round(self.shapiro_gc_p, 6) if self.shapiro_gc_p is not None else None,
            "levene_p": round(self.levene_p, 6) if self.levene_p is not None else None,
            "recommended_test": self.recommended_test,
            "parametric": {
                "t_stat": round(self.t_stat, 6) if self.t_stat is not None else None,
                "p_value": round(self.t_p_value, 6) if self.t_p_value is not None else None,
                "welch_used": self.welch_used,
                "cohens_d": round(self.cohens_d, 6) if self.cohens_d is not None else None,
                "hedges_g": round(self.hedges_g, 6) if self.hedges_g is not None else None,
                "magnitude": self.cohens_d_magnitude,
            },
            "non_parametric": {
                "u_stat": round(self.mann_whitney_u, 6) if self.mann_whitney_u is not None else None,
                "z_stat": round(self.mann_whitney_z, 6) if self.mann_whitney_z is not None else None,
                "p_value": round(self.mann_whitney_p, 6) if self.mann_whitney_p is not None else None,
                "rosenthal_r": round(self.rosenthal_r, 6) if self.rosenthal_r is not None else None,
                "magnitude": self.rosenthal_r_magnitude,
            },
        }


def _shapiro_p(values: np.ndarray) -> float | None:
    if values.size < 3:
        return None
    if float(np.std(values)) == 0.0:
        return None
    _, p = scipy_stats.shapiro(values)
    return float(p)


def compare_groups_statistical(
    ge_values: Sequence[float],
    gc_values: Sequence[float],
    metric_name: str,
    *,
    lower_is_better: bool = True,
) -> GroupComparisonResult:
    """Compare Experimental (GE) vs Control (GC) using parametric and non-parametric tests."""
    ge = np.asarray([float(v) for v in ge_values], dtype=np.float64)
    gc = np.asarray([float(v) for v in gc_values], dtype=np.float64)
    desc_ge = _describe(ge.tolist())
    desc_gc = _describe(gc.tolist())
    n1, n2 = int(ge.size), int(gc.size)
    low_sample = n1 < LOW_SAMPLE_WARNING_THRESHOLD or n2 < LOW_SAMPLE_WARNING_THRESHOLD

    shapiro_ge = _shapiro_p(ge)
    shapiro_gc = _shapiro_p(gc)
    levene_p: float | None = None
    if n1 >= 2 and n2 >= 2:
        if float(np.std(ge)) == 0.0 and float(np.std(gc)) == 0.0:
            levene_p = 1.0
        else:
            _, lp = scipy_stats.levene(ge, gc)
            levene_p = float(lp)

    t_stat: float | None = None
    t_p: float | None = None
    welch_used: bool | None = None
    cohens_d: float | None = None
    hedges_g: float | None = None

    if n1 >= 2 and n2 >= 2:
        equal_var = (levene_p is not None) and (levene_p >= 0.05)
        welch_used = not equal_var
        ts, tp = scipy_stats.ttest_ind(ge, gc, equal_var=equal_var)
        t_stat = float(ts) if not math.isnan(float(ts)) else 0.0
        t_p = float(tp) if not math.isnan(float(tp)) else 1.0

        s1 = float(np.var(ge, ddof=1))
        s2 = float(np.var(gc, ddof=1))
        pooled_var = (((n1 - 1) * s1) + ((n2 - 1) * s2)) / (n1 + n2 - 2)
        pooled_sd = math.sqrt(max(0.0, pooled_var))
        if pooled_sd > 0.0:
            cohens_d = float((np.mean(ge) - np.mean(gc)) / pooled_sd)
            df = n1 + n2 - 2
            correction = 1.0 - (3.0 / (4.0 * df - 1.0)) if df > 1 else 1.0
            hedges_g = cohens_d * correction
        else:
            cohens_d = 0.0
            hedges_g = 0.0

    u_stat: float | None = None
    u_p: float | None = None
    z_mw: float | None = None
    r_rosenthal: float | None = None

    if n1 >= 1 and n2 >= 1:
        res = scipy_stats.mannwhitneyu(ge, gc, alternative="two-sided")
        u_stat = float(res.statistic)
        u_p = float(res.pvalue)
        # Approximate Z from two-sided U with tie correction
        combined = np.concatenate([ge, gc])
        _, tie_counts = np.unique(combined, return_counts=True)
        n_tot = n1 + n2
        mu_u = (n1 * n2) / 2.0
        tie_term = float(np.sum(tie_counts**3 - tie_counts))
        denom = n_tot * (n_tot - 1)
        if denom > 0:
            var_u = (n1 * n2 / 12.0) * ((n_tot + 1.0) - (tie_term / denom))
        else:
            var_u = 0.0
        if var_u > 0.0:
            z_mw = float((u_stat - mu_u) / math.sqrt(var_u))
            r_rosenthal = float(abs(z_mw) / math.sqrt(n_tot))
        else:
            z_mw = 0.0
            r_rosenthal = 0.0

    normal_both = (
        shapiro_ge is not None
        and shapiro_gc is not None
        and shapiro_ge >= 0.05
        and shapiro_gc >= 0.05
    )
    if n1 < 2 or n2 < 2:
        recommended = "insufficient_data"
    elif normal_both:
        recommended = "parametric_t_test"
    else:
        recommended = "mann_whitney_u"

    return GroupComparisonResult(
        metric_name=metric_name,
        lower_is_better=lower_is_better,
        experimental=desc_ge,
        control=desc_gc,
        low_sample_warning=low_sample,
        shapiro_ge_p=shapiro_ge,
        shapiro_gc_p=shapiro_gc,
        levene_p=levene_p,
        recommended_test=recommended,
        t_stat=t_stat,
        t_p_value=t_p,
        welch_used=welch_used,
        cohens_d=cohens_d,
        hedges_g=hedges_g,
        cohens_d_magnitude=_interpret_cohens_d(cohens_d),
        mann_whitney_u=u_stat,
        mann_whitney_z=z_mw,
        mann_whitney_p=u_p,
        rosenthal_r=r_rosenthal,
        rosenthal_r_magnitude=_interpret_rosenthal_r(r_rosenthal),
    )


def _split_by_arm(
    rows: Sequence[dict[str, Any]],
    field_name: str,
) -> tuple[list[float], list[float]]:
    ge: list[float] = []
    gc: list[float] = []
    for row in rows:
        cond = str(row.get("study_condition", "")).strip().lower()
        val = _safe_float(row.get(field_name))
        if val is None:
            continue
        if cond == EXPERIMENTAL_CONDITION:
            ge.append(val)
        elif cond in CONTROL_CONDITIONS:
            gc.append(val)
    return ge, gc


def evaluate_he2_retention_loss(retention_rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Evaluate HE2: retention loss (O1 - O2), delayed retention (O2), and baseline equivalence."""
    comparisons = {
        "absolute_retention_loss": compare_groups_statistical(
            *_split_by_arm(retention_rows, "absolute_retention_loss"),
            metric_name="absolute_retention_loss_pp",
            lower_is_better=True,
        ).to_dict(),
        "delayed_score_o2": compare_groups_statistical(
            *_split_by_arm(retention_rows, "delayed_score_o2"),
            metric_name="delayed_score_o2_percent",
            lower_is_better=False,
        ).to_dict(),
        "relative_retention_loss": compare_groups_statistical(
            *_split_by_arm(retention_rows, "relative_retention_loss"),
            metric_name="relative_retention_loss_percent",
            lower_is_better=True,
        ).to_dict(),
        "baseline_diagnostic_o0": compare_groups_statistical(
            *_split_by_arm(retention_rows, "diagnostic_score_o0"),
            metric_name="diagnostic_score_o0_percent",
            lower_is_better=False,
        ).to_dict(),
        "baseline_immediate_o1": compare_groups_statistical(
            *_split_by_arm(retention_rows, "immediate_score_o1"),
            metric_name="immediate_score_o1_percent",
            lower_is_better=False,
        ).to_dict(),
    }
    return {
        "hypothesis": "HE2",
        "comparisons": comparisons,
    }


def evaluate_he3_relearning_effort(retention_rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Evaluate HE3: Nelson (1985) relearning effort (time and attempts to >= 80%)."""
    ge_sec, gc_sec = _split_by_arm(retention_rows, "relearning_seconds_to_criterion")
    ge_att, gc_att = _split_by_arm(retention_rows, "relearning_attempts_to_criterion")

    time_cmp = compare_groups_statistical(
        ge_sec,
        gc_sec,
        metric_name="relearning_seconds_to_criterion",
        lower_is_better=True,
    )
    attempts_cmp = compare_groups_statistical(
        ge_att,
        gc_att,
        metric_name="relearning_attempts_to_criterion",
        lower_is_better=True,
    )

    time_savings_pct: float | None = None
    if (
        time_cmp.control.mean is not None
        and time_cmp.control.mean > 0.0
        and time_cmp.experimental.mean is not None
    ):
        time_savings_pct = round(
            ((time_cmp.control.mean - time_cmp.experimental.mean) / time_cmp.control.mean) * 100.0,
            2,
        )

    attempts_savings_pct: float | None = None
    if (
        attempts_cmp.control.mean is not None
        and attempts_cmp.control.mean > 0.0
        and attempts_cmp.experimental.mean is not None
    ):
        attempts_savings_pct = round(
            ((attempts_cmp.control.mean - attempts_cmp.experimental.mean) / attempts_cmp.control.mean)
            * 100.0,
            2,
        )

    return {
        "hypothesis": "HE3",
        "relative_time_savings_percent": time_savings_pct,
        "relative_attempts_savings_percent": attempts_savings_pct,
        "comparisons": {
            "relearning_seconds_to_criterion": time_cmp.to_dict(),
            "relearning_attempts_to_criterion": attempts_cmp.to_dict(),
        },
    }
