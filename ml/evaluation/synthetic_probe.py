"""Controlled longitudinal synthetic probe dataset generator.

EXPLICIT METHODOLOGICAL DISCLAIMER:
This generator produces a synthetic probe (`data_origin = "synthetic_probe"`)
for stress-testing model properties, leakage prevention, spacing dynamics, and
calibration across horizons and cold-start regimes when no empirical student
dataset is present. Its results MUST NEVER be reported as empirical efficacy on
real secondary-school students.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta

import numpy as np

from ml.evaluation.data_loader import EvalInteraction


def generate_longitudinal_synthetic_probe(
    seed: int = 42,
    n_students: int = 60,
    n_kcs: int = 8,
    min_events_per_pair: int = 8,
    max_events_per_pair: int = 26,
) -> list[EvalInteraction]:
    """Generate realistic multi-session longitudinal learning traces (synthetic probe).

    Properties modeled:
    - Heterogeneous student latent ability (theta_s) and KC difficulty (beta_k).
    - Long trajectories (up to 26+ items/KC) covering cold-start (1-5), mid (6-20),
      and mature (>20) interaction strata.
    - Multi-horizon gaps: intra-session (<12h, including dt=0 multi-KC ties),
      next-session (12h - 6d), and delayed retention (>= 7d up to 28d).
    - Power-law / spacing-sensitive memory stability: spaced successful recalls
      increase memory stability more than massed cramming; failures lower immediate
      mastery signal while preserving mild testing-effect exposure.
    - Cognitive noise (slip = 0.08, guess = 0.18).
    """
    rng = np.random.default_rng(seed)
    t_origin = datetime(2026, 9, 1, 9, 0, 0, tzinfo=UTC)

    students = [f"syn-std-{i + 1:03d}" for i in range(n_students)]
    kcs = [f"syn-kc-{j + 1:02d}" for j in range(n_kcs)]

    student_ability = {s: float(rng.normal(0.15, 0.70)) for s in students}
    kc_diff_prior = {k: float(rng.uniform(0.25, 0.75)) for k in kcs}
    kc_logit_diff = {k: math.log(kc_diff_prior[k] / (1.0 - kc_diff_prior[k])) for k in kcs}

    events: list[EvalInteraction] = []

    for s_id in students:
        # Each student practices 5 KCs (overlapping across cohort) with varied sequence lengths
        chosen_kcs = rng.choice(kcs, size=min(5, len(kcs)), replace=False)
        session_anchor = t_origin + timedelta(hours=float(rng.uniform(0.0, 24.0)))

        # Create occasional simultaneous multi-KC assessment sessions (dt = 0 across KCs)
        multi_kc_time = session_anchor + timedelta(days=10)

        for kc_idx, kc_id in enumerate(chosen_kcs):
            n_items = int(rng.integers(min_events_per_pair, max_events_per_pair + 1))
            curr_t = session_anchor + timedelta(minutes=float(kc_idx * 15))
            stability_days = max(0.6, 2.2 * math.exp(0.35 * (student_ability[s_id] - kc_logit_diff[kc_id])))
            successes = 0
            failures = 0
            last_t: datetime | None = None

            for idx in range(n_items):
                if idx > 0:
                    # Mix intra-session (<12h), next-session (1-5d), and delayed (>=7d) gaps
                    r_gap = float(rng.uniform(0.0, 1.0))
                    if r_gap < 0.42:
                        # Intra-session item (2 min - 3 hours)
                        gap_hours = float(rng.uniform(0.05, 3.0))
                    elif r_gap < 0.78:
                        # Next session (12h - 5 days)
                        gap_hours = float(rng.uniform(14.0, 120.0))
                    else:
                        # Delayed retention probe (7d - 24d)
                        gap_hours = float(rng.uniform(170.0, 576.0))
                    curr_t = curr_t + timedelta(hours=gap_hours)

                # Inject one simultaneous multi-KC tie batch mid-trajectory
                ev_time = multi_kc_time if idx == 4 and curr_t < multi_kc_time else curr_t
                if idx == 4 and curr_t < multi_kc_time:
                    curr_t = multi_kc_time

                dt_days = (
                    0.0
                    if last_t is None
                    else max(0.0, (ev_time - last_t).total_seconds() / 86400.0)
                )

                # Latent recall probability combining ability, practice, and power-law decay
                # (1 + dt / stability)^(-0.55) modulated by learned mastery
                learned_logit = (
                    student_ability[s_id]
                    - kc_logit_diff[kc_id]
                    + 0.42 * math.log1p(successes)
                    - 0.25 * math.log1p(failures)
                )
                base_mastery = 1.0 / (1.0 + math.exp(-learned_logit))
                if last_t is None:
                    retention_factor = 1.0
                else:
                    retention_factor = (1.0 + dt_days / max(0.25, stability_days)) ** (-0.55)

                p_latent = base_mastery * retention_factor
                slip, guess = 0.08, 0.18
                p_obs = p_latent * (1.0 - slip) + (1.0 - p_latent) * guess
                is_ok = 1 if float(rng.uniform(0.0, 1.0)) < p_obs else 0

                events.append(
                    EvalInteraction(
                        student_id_pseudo=s_id,
                        question_id=f"syn-q-{kc_id}-{(idx % 6) + 1}",
                        kc_id=str(kc_id),
                        correct=is_ok,
                        timestamp=ev_time,
                        kc_difficulty_prior=kc_diff_prior[str(kc_id)],
                        response_time_seconds=float(rng.uniform(6.0, 35.0)),
                    )
                )

                # Update spacing-aware stability
                if is_ok == 1:
                    successes += 1
                    # Spacing bonus: reviewing after >= 12h reinforces stability much more than cramming
                    spacing_bonus = 1.45 if dt_days >= 0.5 else 1.08
                    stability_days = min(60.0, stability_days * spacing_bonus)
                else:
                    failures += 1
                    stability_days = max(0.4, stability_days * 0.72)

                last_t = ev_time

    events.sort(key=lambda e: (e.student_id_pseudo, e.timestamp, e.question_id, e.kc_id))
    return events
