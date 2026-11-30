"""Lightweight retention models compared under the leakage-free walk-forward protocol.

Model Families:
1. Production / Current Runtime:
   - `ProductionFallbackModel`: static `clamp(1 - kc_difficulty_prior, 0.2, 0.8)`.
   - `RuntimeDevHLRModel`: `HalfLifeRegressionModel` (`ml/src/baselines/hlr_model.py`).
   - `RuntimeExtendedDAS3HModel`: `ExtendedDAS3HModel` (`ml/src/das3h/model.py`).
2. Non-decay Baselines:
   - `BaselineStandardBKT`: `StandardBKTModel` (Corbett & Anderson, 1995).
   - `BaselineStandardPFA`: `StandardPFAModel` (Pavlik et al., 2009).
3. Calibrated Exponential / Window Temporal Models:
   - `CalibratedDAS3HModel`: L2 logistic regression on causal W1..W5 + spacing + prior logit + Platt calibration.
   - `CalibratedExpHLRModel`: L2-fitted exponential decay model fixing HLR cold-start & failure sign issues + Platt calibration.
4. Lightweight Non-Exponential Decay Models (Power-Law & HiTSKT-Inspired):
   - `PowerLawDecayCalibratedModel`: Power-law forgetting in logit space + Platt calibration.
   - `HiTSKTInverseCurveModel`: Lightweight inverse-logistic decay with slip/guess & spacing stability + Platt calibration.
"""

from __future__ import annotations

import math
import pickle
import uuid
from collections import defaultdict
from datetime import datetime
from typing import Any

import numpy as np
from scipy.optimize import minimize
from sklearn.linear_model import LogisticRegression

from ml.evaluation.data_loader import EvalInteraction
from ml.src.baselines.bkt_model import StandardBKTModel
from ml.src.baselines.hlr_model import HalfLifeRegressionModel
from ml.src.baselines.pfa_model import StandardPFAModel
from ml.src.contracts.exposure_contract import StudentInteractionEvent
from ml.src.das3h.model import ExtendedDAS3HModel
from ml.src.features.temporal_retention_extractor import WINDOW_BOUNDS_SECONDS


def _to_contract_event(ev: EvalInteraction) -> StudentInteractionEvent:
    return StudentInteractionEvent(
        event_id=uuid.uuid4(),
        student_id_pseudo=ev.student_id_pseudo,
        kc_id=ev.kc_id,
        question_id=ev.question_id,
        event_timestamp=ev.timestamp,
        is_correct=ev.correct,
        response_time_seconds=ev.response_time_seconds,
        question_difficulty=ev.kc_difficulty_prior,
    )


def _sigmoid(x: float) -> float:
    if x >= 0:
        return 1.0 / (1.0 + math.exp(-min(30.0, x)))
    z = math.exp(max(-30.0, x))
    return z / (1.0 + z)


def _logit(p: float) -> float:
    pc = min(0.999, max(0.001, p))
    return math.log(pc / (1.0 - pc))


def _fit_kc_difficulty_priors(events: list[EvalInteraction], l2: float = 4.0) -> dict[str, float]:
    """Empirical Bayes smoothed KC difficulty logit from training events only."""
    counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for ev in events:
        counts[ev.kc_id][0] += ev.correct
        counts[ev.kc_id][1] += 1
    out: dict[str, float] = {}
    for kc_id, (succ, tot) in counts.items():
        # Smooth toward 0.50 with pseudo-count l2
        rate = (succ + 0.5 * l2) / (tot + l2)
        out[kc_id] = _logit(1.0 - rate)  # higher -> harder KC
    return out


def _compute_causal_features(
    kc_id: str,
    kc_difficulty_prior: float,
    target_time: datetime,
    prior_kc_history: list[EvalInteraction],
    prior_student_history: list[EvalInteraction],
    kc_diff_map: dict[str, float],
) -> np.ndarray:
    """Extract leakage-free feature vector for a target prediction timestamp."""
    s_w = [0.0] * 5
    f_w = [0.0] * 5
    s_tot = 0
    f_tot = 0
    spaced_sessions = 0
    prev_t: datetime | None = None

    for ev in prior_kc_history:
        dt_sec = max(0.0, (target_time - ev.timestamp).total_seconds())
        for w_idx, (low, high) in enumerate(WINDOW_BOUNDS_SECONDS):
            if low <= dt_sec < high:
                if ev.correct == 1:
                    s_w[w_idx] += 1.0
                else:
                    f_w[w_idx] += 1.0
                break
        if ev.correct == 1:
            s_tot += 1
        else:
            f_tot += 1
        if prev_t is None or (ev.timestamp - prev_t).total_seconds() >= 12.0 * 3600.0:
            spaced_sessions += 1
        prev_t = ev.timestamp

    has_history = 1.0 if prior_kc_history else 0.0
    dt_last_days = (
        max(0.0, (target_time - prior_kc_history[-1].timestamp).total_seconds() / 86400.0)
        if prior_kc_history
        else 0.0
    )

    # Student-level smoothed success signal (strictly prior across all KCs)
    stu_n = len(prior_student_history)
    stu_acc = (
        (sum(e.correct for e in prior_student_history) + 2.0 * 0.6) / (stu_n + 2.0)
        if stu_n > 0
        else 0.6
    )
    stu_ability_est = _logit(stu_acc) * (stu_n / (stu_n + 4.0))

    diff_logit = kc_diff_map.get(kc_id, _logit(kc_difficulty_prior))

    # 16 features: 5 S_w, 5 F_w, log1p(dt), has_hist, diff_logit, stu_ability, log1p(spaced), log1p(s_tot)-log1p(f_tot)
    return np.array(
        [
            *s_w,
            *f_w,
            math.log1p(dt_last_days),
            has_history,
            diff_logit,
            stu_ability_est,
            math.log1p(spaced_sessions),
            math.log1p(s_tot) - 0.8 * math.log1p(f_tot),
        ],
        dtype=np.float64,
    )


def _walk_events_with_batch_mask(
    events: list[EvalInteraction],
) -> list[tuple[EvalInteraction, list[EvalInteraction], list[EvalInteraction]]]:
    """Yield (event, prior_kc_history, prior_student_history) with dt=0 batch masking."""
    by_student: dict[str, list[EvalInteraction]] = defaultdict(list)
    for ev in events:
        by_student[ev.student_id_pseudo].append(ev)

    samples: list[tuple[EvalInteraction, list[EvalInteraction], list[EvalInteraction]]] = []
    for s_events in by_student.values():
        s_events.sort(key=lambda e: (e.timestamp, e.question_id, e.kc_id))
        stu_hist: list[EvalInteraction] = []
        kc_hist_map: dict[str, list[EvalInteraction]] = defaultdict(list)
        i = 0
        n = len(s_events)
        while i < n:
            ts = s_events[i].timestamp
            j = i + 1
            while j < n and s_events[j].timestamp == ts:
                j += 1
            batch = s_events[i:j]
            for ev in batch:
                samples.append((ev, list(kc_hist_map[ev.kc_id]), list(stu_hist)))
            for ev in batch:
                stu_hist.append(ev)
                kc_hist_map[ev.kc_id].append(ev)
            i = j
    return samples


class _PlattCalibratorMixin:
    """Optional Platt (logistic) scaling fitted strictly on calibration split."""

    def __init__(self) -> None:
        self._platt_a: float = 1.0
        self._platt_b: float = 0.0

    def _fit_platt(self, raw_probs: list[float], y_true: list[int]) -> None:
        if len(raw_probs) < 20 or len(set(y_true)) < 2:
            self._platt_a, self._platt_b = 1.0, 0.0
            return
        logits = np.array([[_logit(p)] for p in raw_probs], dtype=np.float64)
        y_arr = np.array(y_true, dtype=np.int32)
        lr = LogisticRegression(C=10.0, solver="lbfgs", max_iter=200)
        lr.fit(logits, y_arr)
        self._platt_a = float(lr.coef_[0][0])
        self._platt_b = float(lr.intercept_[0])

    def _calibrate(self, raw_prob: float) -> float:
        return _sigmoid(self._platt_a * _logit(raw_prob) + self._platt_b)


# =============================================================================
# 1. Production / Current Runtime Models
# =============================================================================


class ProductionFallbackModel:
    """Exact static heuristic currently executing in ENVIRONMENT=production."""

    name = "Prod-Fallback-Current"
    supports_time_decay = False

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        return None

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        return max(0.20, min(0.80, 1.0 - kc_difficulty_prior))

    def parameter_size_bytes(self) -> int:
        return len(pickle.dumps({"bounds": (0.20, 0.80)}))


class RuntimeDevHLRModel:
    """Current HalfLifeRegressionModel active in dev/test fallback."""

    name = "Dev-HLR-Current"
    supports_time_decay = True

    def __init__(self) -> None:
        self._model = HalfLifeRegressionModel()

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._model = HalfLifeRegressionModel()
        self._model.fit([_to_contract_event(e) for e in train_events])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        if not prior_kc_history:
            # First unseen event -> delta=0 -> HLR evaluates 2^0 = 0.999
            return 0.999
        last_ts = prior_kc_history[-1].timestamp
        delta_sec = max(0.0, (target_time - last_ts).total_seconds())
        contract_hist = [_to_contract_event(e) for e in prior_kc_history]
        return self._model.predict_retention(
            student_id=student_id,
            kc_id=kc_id,
            delta_seconds=delta_sec,
            history=contract_hist,
            reference_time=target_time,
        )

    def parameter_size_bytes(self) -> int:
        return len(
            pickle.dumps(
                {
                    "weights": (
                        self._model.base_half_life_days,
                        self._model.theta_success,
                        self._model.theta_failure,
                        self._model.theta_volume,
                    ),
                    "kc_difficulties": self._model.kc_difficulties,
                }
            )
        )


class RuntimeExtendedDAS3HModel:
    """Current ExtendedDAS3HModel instantiated when active_model/metadata.json exists."""

    name = "ExtendedDAS3H-Current"
    supports_time_decay = True

    def __init__(self) -> None:
        self._model = ExtendedDAS3HModel()

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._model = ExtendedDAS3HModel()
        self._model.fit([_to_contract_event(e) for e in train_events])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        # Mirror RetentionInferenceService: fit per KC history when available
        local_model = ExtendedDAS3HModel()
        local_model.kc_difficulties = dict(self._model.kc_difficulties)
        contract_hist = [_to_contract_event(e) for e in prior_kc_history]
        if contract_hist:
            local_model.fit(contract_hist)
        return local_model.predict_retention(
            student_id=student_id,
            kc_id=kc_id,
            delta_seconds=0.0,
            history=contract_hist,
            reference_time=target_time,
        )

    def parameter_size_bytes(self) -> int:
        return len(
            pickle.dumps(
                {
                    "alpha": self._model.alpha_weights,
                    "beta": self._model.beta_weights,
                    "gamma": self._model.decay_gamma,
                    "kc_difficulties": self._model.kc_difficulties,
                }
            )
        )


# =============================================================================
# 2. Baselines Without Temporal Decay
# =============================================================================


class BaselineStandardBKT:
    """Corbett & Anderson (1995) 4-parameter BKT without temporal decay."""

    name = "Baseline-BKT-Static"
    supports_time_decay = False

    def __init__(self) -> None:
        self._model = StandardBKTModel()

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._model = StandardBKTModel()
        self._model.fit([_to_contract_event(e) for e in train_events])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        contract_hist = [_to_contract_event(e) for e in prior_kc_history]
        return self._model.predict_retention(
            student_id=student_id,
            kc_id=kc_id,
            delta_seconds=0.0,
            history=contract_hist,
            reference_time=target_time,
        )

    def parameter_size_bytes(self) -> int:
        return len(pickle.dumps(self._model.kc_params))


class BaselineStandardPFA:
    """Pavlik et al. (2009) Performance Factor Analysis without temporal decay."""

    name = "Baseline-PFA-Static"
    supports_time_decay = False

    def __init__(self) -> None:
        self._model = StandardPFAModel()

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._model = StandardPFAModel()
        self._model.fit([_to_contract_event(e) for e in train_events])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        contract_hist = [_to_contract_event(e) for e in prior_kc_history]
        return self._model.predict_retention(
            student_id=student_id,
            kc_id=kc_id,
            delta_seconds=0.0,
            history=contract_hist,
            reference_time=target_time,
        )

    def parameter_size_bytes(self) -> int:
        return len(pickle.dumps(self._model.kc_params))


# =============================================================================
# 3. Calibrated Exponential / Window Temporal Models
# =============================================================================


class CalibratedDAS3HModel(_PlattCalibratorMixin):
    """L2-fitted DAS3H logistic model with temporal windows, spacing, & Platt scaling."""

    name = "Calibrated-DAS3H"
    supports_time_decay = True

    def __init__(self) -> None:
        super().__init__()
        self._clf = LogisticRegression(C=0.5, solver="lbfgs", max_iter=500)
        self._kc_diff_map: dict[str, float] = {}

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._kc_diff_map = _fit_kc_difficulty_priors(train_events)
        train_samples = _walk_events_with_batch_mask(train_events)
        x_train = np.vstack(
            [
                _compute_causal_features(
                    ev.kc_id,
                    ev.kc_difficulty_prior,
                    ev.timestamp,
                    kc_hist,
                    stu_hist,
                    self._kc_diff_map,
                )
                for ev, kc_hist, stu_hist in train_samples
            ]
        )
        y_train = np.array([ev.correct for ev, _, _ in train_samples], dtype=np.int32)
        self._clf = LogisticRegression(C=0.5, solver="lbfgs", max_iter=500)
        self._clf.fit(x_train, y_train)

        if cal_events:
            cal_samples = _walk_events_with_batch_mask(cal_events)
            raw_probs = [
                self._raw_predict(
                    ev.kc_id,
                    ev.kc_difficulty_prior,
                    ev.timestamp,
                    kc_hist,
                    stu_hist,
                )
                for ev, kc_hist, stu_hist in cal_samples
            ]
            self._fit_platt(raw_probs, [ev.correct for ev, _, _ in cal_samples])

    def _raw_predict(
        self,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        x = _compute_causal_features(
            kc_id,
            kc_difficulty_prior,
            target_time,
            prior_kc_history,
            prior_student_history,
            self._kc_diff_map,
        ).reshape(1, -1)
        return float(self._clf.predict_proba(x)[0, 1])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        raw = self._raw_predict(
            kc_id, kc_difficulty_prior, target_time, prior_kc_history, prior_student_history
        )
        return self._calibrate(raw)

    def parameter_size_bytes(self) -> int:
        return len(
            pickle.dumps(
                {
                    "coef": self._clf.coef_,
                    "intercept": self._clf.intercept_,
                    "kc_diff": self._kc_diff_map,
                    "platt": (self._platt_a, self._platt_b),
                }
            )
        )


class CalibratedExpHLRModel(_PlattCalibratorMixin):
    """Calibrated exponential retention curve with spacing-aware half-life and slip/guess floor."""

    name = "Calibrated-Exp-HLR"
    supports_time_decay = True

    def __init__(self) -> None:
        super().__init__()
        self._params = np.array([0.5, 0.6, -0.4, 0.5, 0.4, 0.8, 0.15], dtype=np.float64)
        self._kc_diff_map: dict[str, float] = {}

    @staticmethod
    def _extract_stats(
        ev_kc_id: str,
        kc_diff_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
        kc_diff_map: dict[str, float],
    ) -> tuple[float, float, float, float, float, float]:
        s_cnt = 0
        f_cnt = 0
        spaced_ok = 0
        prev_ok_t: datetime | None = None
        for ev in prior_kc_history:
            if ev.correct == 1:
                s_cnt += 1
                if prev_ok_t is not None and (ev.timestamp - prev_ok_t).total_seconds() >= 12.0 * 3600.0:
                    spaced_ok += 1
                prev_ok_t = ev.timestamp
            else:
                f_cnt += 1

        dt_days = (
            max(0.0, (target_time - prior_kc_history[-1].timestamp).total_seconds() / 86400.0)
            if prior_kc_history
            else 0.0
        )
        stu_n = len(prior_student_history)
        stu_acc = (sum(e.correct for e in prior_student_history) + 1.2) / (stu_n + 2.0)
        stu_theta = _logit(stu_acc) * (stu_n / (stu_n + 4.0))
        diff_logit = kc_diff_map.get(ev_kc_id, _logit(kc_diff_prior))
        return (
            float(math.log1p(s_cnt)),
            float(math.log1p(f_cnt)),
            float(math.log1p(spaced_ok)),
            dt_days,
            stu_theta,
            diff_logit,
        )

    def _forward_prob(self, params: np.ndarray, stats: tuple[float, float, float, float, float, float]) -> float:
        b0, ws, wf, wsp, w_stu, h0_log, w_diff = params
        ls, lf, lsp, dt_days, stu_theta, diff_logit = stats
        # Immediate mastery probability in [0, 1]
        p_mastery = _sigmoid(b0 + ws * ls + wf * lf + w_stu * stu_theta - w_diff * diff_logit)
        # Spacing-extended half-life (days)
        h_days = math.exp(np.clip(h0_log + 0.35 * ls + wsp * lsp + 0.15 * wf * lf - 0.25 * diff_logit, -2.0, 5.0))
        p_recall = p_mastery * (2.0 ** (-dt_days / h_days))
        # Realistic guess floor + slip ceiling
        return 0.15 + 0.80 * p_recall

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._kc_diff_map = _fit_kc_difficulty_priors(train_events)
        samples = _walk_events_with_batch_mask(train_events)
        stats_list = [
            self._extract_stats(
                ev.kc_id,
                ev.kc_difficulty_prior,
                ev.timestamp,
                kc_hist,
                stu_hist,
                self._kc_diff_map,
            )
            for ev, kc_hist, stu_hist in samples
        ]
        y_arr = np.array([ev.correct for ev, _, _ in samples], dtype=np.float64)

        def loss_fn(p: np.ndarray) -> float:
            total = 0.0
            for st, y in zip(stats_list, y_arr, strict=True):
                pr = min(0.999, max(0.001, self._forward_prob(p, st)))
                total -= y * math.log(pr) + (1.0 - y) * math.log(1.0 - pr)
            return float(total / len(y_arr) + 0.005 * float(np.sum(p**2)))

        bounds = [
            (-3.0, 3.0),   # b0
            (0.0, 3.0),    # ws >= 0 (successes increase mastery)
            (-3.0, 0.0),   # wf <= 0 (failures decrease mastery)
            (0.0, 2.0),    # wsp >= 0 (spacing increases stability)
            (0.0, 2.0),    # w_stu >= 0
            (-1.5, 3.0),   # h0_log
            (0.0, 2.0),    # w_diff >= 0
        ]
        res = minimize(loss_fn, self._params, method="L-BFGS-B", bounds=bounds, options={"maxiter": 80})
        self._params = res.x.astype(np.float64)

        if cal_events:
            cal_samples = _walk_events_with_batch_mask(cal_events)
            raw_probs = [
                self._forward_prob(
                    self._params,
                    self._extract_stats(
                        ev.kc_id,
                        ev.kc_difficulty_prior,
                        ev.timestamp,
                        kc_hist,
                        stu_hist,
                        self._kc_diff_map,
                    ),
                )
                for ev, kc_hist, stu_hist in cal_samples
            ]
            self._fit_platt(raw_probs, [ev.correct for ev, _, _ in cal_samples])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        st = self._extract_stats(
            kc_id, kc_difficulty_prior, target_time, prior_kc_history, prior_student_history, self._kc_diff_map
        )
        return self._calibrate(self._forward_prob(self._params, st))

    def parameter_size_bytes(self) -> int:
        return len(
            pickle.dumps(
                {
                    "params": self._params,
                    "kc_diff": self._kc_diff_map,
                    "platt": (self._platt_a, self._platt_b),
                }
            )
        )


# =============================================================================
# 4. Lightweight Non-Exponential Decay Models (Power-Law & HiTSKT-Inspired)
# =============================================================================


class PowerLawDecayCalibratedModel(_PlattCalibratorMixin):
    """Power-law forgetting curve in logit space (1 + dt)^(-alpha) + spacing + Platt scaling."""

    name = "PowerLaw-Calibrated"
    supports_time_decay = True

    def __init__(self) -> None:
        super().__init__()
        self._clf = LogisticRegression(C=0.5, solver="lbfgs", max_iter=500)
        self._kc_diff_map: dict[str, float] = {}

    def _featurize(
        self,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> np.ndarray:
        s_cnt = sum(1 for e in prior_kc_history if e.correct == 1)
        f_cnt = sum(1 for e in prior_kc_history if e.correct == 0)
        spaced_ok = 0
        prev_ok: datetime | None = None
        for ev in prior_kc_history:
            if ev.correct == 1:
                if prev_ok is not None and (ev.timestamp - prev_ok).total_seconds() >= 12.0 * 3600.0:
                    spaced_ok += 1
                prev_ok = ev.timestamp

        dt_days = (
            max(0.0, (target_time - prior_kc_history[-1].timestamp).total_seconds() / 86400.0)
            if prior_kc_history
            else 0.0
        )
        # Power-law decay interactions: ln(1 + dt) and spacing-attenuated ln(1 + dt) / (1 + 0.5*spaced_ok)
        log_dt = math.log1p(dt_days)
        attenuated_log_dt = log_dt / (1.0 + 0.45 * spaced_ok)

        stu_n = len(prior_student_history)
        stu_acc = (sum(e.correct for e in prior_student_history) + 1.2) / (stu_n + 2.0)
        stu_theta = _logit(stu_acc) * (stu_n / (stu_n + 4.0))
        diff_logit = self._kc_diff_map.get(kc_id, _logit(kc_difficulty_prior))

        return np.array(
            [
                math.log1p(s_cnt),
                math.log1p(f_cnt),
                math.log1p(spaced_ok),
                log_dt,
                attenuated_log_dt,
                diff_logit,
                stu_theta,
                1.0 if prior_kc_history else 0.0,
            ],
            dtype=np.float64,
        )

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._kc_diff_map = _fit_kc_difficulty_priors(train_events)
        train_samples = _walk_events_with_batch_mask(train_events)
        x_train = np.vstack(
            [
                self._featurize(
                    ev.kc_id, ev.kc_difficulty_prior, ev.timestamp, kc_hist, stu_hist
                )
                for ev, kc_hist, stu_hist in train_samples
            ]
        )
        y_train = np.array([ev.correct for ev, _, _ in train_samples], dtype=np.int32)
        self._clf = LogisticRegression(C=0.5, solver="lbfgs", max_iter=500)
        self._clf.fit(x_train, y_train)

        if cal_events:
            cal_samples = _walk_events_with_batch_mask(cal_events)
            x_cal = np.vstack(
                [
                    self._featurize(
                        ev.kc_id, ev.kc_difficulty_prior, ev.timestamp, kc_hist, stu_hist
                    )
                    for ev, kc_hist, stu_hist in cal_samples
                ]
            )
            raw_probs = [float(p) for p in self._clf.predict_proba(x_cal)[:, 1]]
            self._fit_platt(raw_probs, [ev.correct for ev, _, _ in cal_samples])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        x = self._featurize(
            kc_id, kc_difficulty_prior, target_time, prior_kc_history, prior_student_history
        ).reshape(1, -1)
        raw = float(self._clf.predict_proba(x)[0, 1])
        return self._calibrate(raw)

    def parameter_size_bytes(self) -> int:
        return len(
            pickle.dumps(
                {
                    "coef": self._clf.coef_,
                    "intercept": self._clf.intercept_,
                    "kc_diff": self._kc_diff_map,
                    "platt": (self._platt_a, self._platt_b),
                }
            )
        )


class HiTSKTInverseCurveModel(_PlattCalibratorMixin):
    """Lightweight HiTSKT/Sha-inspired inverse-logistic retention curve (NumPy/SciPy only).

    Formulation:
        z_0 = b0 + w_s * ln(1+S) + w_f * ln(1+F) + w_stu * theta_s - w_diff * beta_k
        R(dt) = 1 / (1 + (dt_days / stability)^alpha)
        P_obs = guess + (1 - slip - guess) * sigmoid(z_0) * R(dt)
    where stability = exp(s0 + g_sp * ln(1 + spaced_ok) + g_s * ln(1 + S)).
    """

    name = "HiTSKT-InverseCurve"
    supports_time_decay = True

    def __init__(self) -> None:
        super().__init__()
        # [b0, ws, wf, w_stu, w_diff, s0, g_sp, g_s, alpha]
        self._params = np.array([0.2, 0.55, -0.35, 0.45, 0.7, 0.8, 0.6, 0.25, 0.75], dtype=np.float64)
        self._kc_diff_map: dict[str, float] = {}

    @staticmethod
    def _stats(
        kc_id: str,
        kc_diff_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
        kc_diff_map: dict[str, float],
    ) -> tuple[float, float, float, float, float, float]:
        return CalibratedExpHLRModel._extract_stats(
            kc_id, kc_diff_prior, target_time, prior_kc_history, prior_student_history, kc_diff_map
        )

    def _forward_prob(self, params: np.ndarray, st: tuple[float, float, float, float, float, float]) -> float:
        b0, ws, wf, w_stu, w_diff, s0, g_sp, g_s, alpha = params
        ls, lf, lsp, dt_days, stu_theta, diff_logit = st
        mastery = _sigmoid(b0 + ws * ls + wf * lf + w_stu * stu_theta - w_diff * diff_logit)
        if dt_days <= 0.0:
            retention = 1.0
        else:
            stability = math.exp(np.clip(s0 + g_sp * lsp + g_s * ls - 0.2 * diff_logit, -2.0, 5.0))
            retention = 1.0 / (1.0 + (dt_days / stability) ** alpha)
        return 0.16 + 0.78 * mastery * retention

    def fit_population(
        self,
        train_events: list[EvalInteraction],
        cal_events: list[EvalInteraction] | None = None,
    ) -> None:
        self._kc_diff_map = _fit_kc_difficulty_priors(train_events)
        samples = _walk_events_with_batch_mask(train_events)
        stats_list = [
            self._stats(
                ev.kc_id,
                ev.kc_difficulty_prior,
                ev.timestamp,
                kc_hist,
                stu_hist,
                self._kc_diff_map,
            )
            for ev, kc_hist, stu_hist in samples
        ]
        y_arr = np.array([ev.correct for ev, _, _ in samples], dtype=np.float64)

        def loss_fn(p: np.ndarray) -> float:
            total = 0.0
            for st, y in zip(stats_list, y_arr, strict=True):
                pr = min(0.999, max(0.001, self._forward_prob(p, st)))
                total -= y * math.log(pr) + (1.0 - y) * math.log(1.0 - pr)
            return float(total / len(y_arr) + 0.005 * float(np.sum(p**2)))

        bounds = [
            (-3.0, 3.0),
            (0.0, 3.0),
            (-3.0, 0.0),
            (0.0, 2.0),
            (0.0, 2.0),
            (-1.5, 3.0),
            (0.0, 2.5),
            (0.0, 2.0),
            (0.25, 2.0),
        ]
        res = minimize(loss_fn, self._params, method="L-BFGS-B", bounds=bounds, options={"maxiter": 80})
        self._params = res.x.astype(np.float64)

        if cal_events:
            cal_samples = _walk_events_with_batch_mask(cal_events)
            raw_probs = [
                self._forward_prob(
                    self._params,
                    self._stats(
                        ev.kc_id,
                        ev.kc_difficulty_prior,
                        ev.timestamp,
                        kc_hist,
                        stu_hist,
                        self._kc_diff_map,
                    ),
                )
                for ev, kc_hist, stu_hist in cal_samples
            ]
            self._fit_platt(raw_probs, [ev.correct for ev, _, _ in cal_samples])

    def predict_next(
        self,
        student_id: str,
        kc_id: str,
        kc_difficulty_prior: float,
        target_time: datetime,
        prior_kc_history: list[EvalInteraction],
        prior_student_history: list[EvalInteraction],
    ) -> float:
        st = self._stats(
            kc_id, kc_difficulty_prior, target_time, prior_kc_history, prior_student_history, self._kc_diff_map
        )
        return self._calibrate(self._forward_prob(self._params, st))

    def parameter_size_bytes(self) -> int:
        return len(
            pickle.dumps(
                {
                    "params": self._params,
                    "kc_diff": self._kc_diff_map,
                    "platt": (self._platt_a, self._platt_b),
                }
            )
        )


def build_benchmark_models() -> list[Any]:
    """Instantiate all 9 models in exact benchmark comparison order."""
    return [
        ProductionFallbackModel(),
        RuntimeDevHLRModel(),
        RuntimeExtendedDAS3HModel(),
        BaselineStandardBKT(),
        BaselineStandardPFA(),
        CalibratedDAS3HModel(),
        CalibratedExpHLRModel(),
        PowerLawDecayCalibratedModel(),
        HiTSKTInverseCurveModel(),
    ]
