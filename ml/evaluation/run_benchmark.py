"""Reproducible CLI for leakage-free offline retention evaluation and model comparison.

Usage:
    # Controlled synthetic longitudinal probe (default when no empirical public CSV/Parquet is supplied)
    python3 -m ml.evaluation.run_benchmark --seeds 42 101 2026 --output-dir ml/evaluation/results

    # External public dataset with real timestamps (student_id, question_id, kc_id, correct, timestamp)
    python3 -m ml.evaluation.run_benchmark --dataset-path ml/datasets/public_kt.csv --seeds 42 101 2026
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

from ml.evaluation.data_loader import EvalInteraction, load_public_kt_dataset
from ml.evaluation.models import build_benchmark_models
from ml.evaluation.protocol import (
    evaluate_walk_forward,
    split_students_disjoint,
    summarize_predictions_by_slice,
)
from ml.evaluation.synthetic_probe import generate_longitudinal_synthetic_probe


def _aggregate_seed_runs(
    per_seed_records: list[dict[str, Any]],
) -> dict[str, Any]:
    """Aggregate metrics (mean and std across seeds) per model and evaluation slice."""
    grouped: dict[str, dict[str, list[dict[str, float]]]] = defaultdict(lambda: defaultdict(list))
    eff_grouped: dict[str, list[dict[str, float]]] = defaultdict(list)
    decay_flags: dict[str, bool] = {}

    for rec in per_seed_records:
        m = rec["model_name"]
        decay_flags[m] = rec["supports_time_decay"]
        eff_grouped[m].append(rec["efficiency"])
        for slice_name, metrics in rec["slices"].items():
            grouped[m][slice_name].append(metrics)

    summary: dict[str, Any] = {}
    metric_keys = [
        "roc_auc",
        "mcc",
        "accuracy",
        "f1",
        "specificity",
        "ece",
        "brier_score",
        "log_loss",
    ]
    eff_keys = ["train_time_ms", "infer_total_ms", "infer_per_query_ms", "param_bytes"]

    for m_name, slice_map in grouped.items():
        agg_slices: dict[str, Any] = {}
        for s_name, rows in slice_map.items():
            s_agg: dict[str, Any] = {
                "n_samples_mean": round(float(np.mean([r["n_samples"] for r in rows])), 1),
                "positive_rate_mean": round(float(np.mean([r["positive_rate"] for r in rows])), 4),
            }
            for k in metric_keys:
                vals = [float(r[k]) for r in rows]
                s_agg[k] = {
                    "mean": round(float(np.mean(vals)), 4),
                    "std": round(float(np.std(vals, ddof=0)), 4),
                }
            agg_slices[s_name] = s_agg

        eff_rows = eff_grouped[m_name]
        eff_agg = {
            k: {
                "mean": round(float(np.mean([r[k] for r in eff_rows])), 3),
                "std": round(float(np.std([r[k] for r in eff_rows], ddof=0)), 3),
            }
            for k in eff_keys
        }
        summary[m_name] = {
            "supports_time_decay": decay_flags[m_name],
            "slices": agg_slices,
            "efficiency": eff_agg,
        }
    return summary


def _fmt(entry: dict[str, float]) -> str:
    return f"{entry['mean']:.4f} ± {entry['std']:.4f}"


def render_markdown_report(report: dict[str, Any]) -> str:
    """Render structured Markdown tables from benchmark JSON report."""
    lines: list[str] = []
    meta = report["metadata"]
    lines.append("# Offline Retention Benchmark Report")
    lines.append("")
    lines.append(f"- **Data Origin:** `{meta['data_origin']}` ({meta['data_note']})")
    lines.append(f"- **Seeds:** `{meta['seeds']}`")
    lines.append(f"- **Total Events per Seed (mean):** `{meta['total_events_mean']}`")
    lines.append(f"- **Generated At:** `{meta['generated_at']}`")
    lines.append("")

    models = report["summary"]
    target_slices = [
        ("overall", "Global (Walk-Forward All Test Events)"),
        ("horizon:next_response", "Horizonte: Next-Response (dt < 12h)"),
        ("horizon:next_session", "Horizonte: Next-Session (12h <= dt < 7d)"),
        ("horizon:delayed_retention", "Horizonte: Delayed Retention (dt >= 7d)"),
        ("cold_start:1-5", "Cold-Start: Interacciones 1–5"),
        ("cold_start:6-20", "Régimen Medio: Interacciones 6–20"),
        ("cold_start:>20", "Régimen Maduro: Interacciones >20"),
    ]

    for slice_key, title in target_slices:
        lines.append(f"## {title}")
        lines.append("")
        lines.append(
            "| Modelo | Decay | N | ROC-AUC | MCC | Acc | F1 | Spec (TNR) | ECE | Brier | LogLoss |"
        )
        lines.append("|---|---:|---:|---|---|---|---|---|---|---|---|")
        for m_name, m_data in models.items():
            s = m_data["slices"].get(slice_key)
            if not s:
                continue
            decay_lbl = "Sí" if m_data["supports_time_decay"] else "No"
            lines.append(
                f"| `{m_name}` | {decay_lbl} | {int(s['n_samples_mean'])} | "
                f"{_fmt(s['roc_auc'])} | {_fmt(s['mcc'])} | {_fmt(s['accuracy'])} | "
                f"{_fmt(s['f1'])} | {_fmt(s['specificity'])} | {_fmt(s['ece'])} | "
                f"{_fmt(s['brier_score'])} | {_fmt(s['log_loss'])} |"
            )
        lines.append("")

    lines.append("## Eficiencia y Tamaño de Parámetros")
    lines.append("")
    lines.append("| Modelo | Train (ms) | Infer Total (ms) | Infer / Query (ms) | Tamaño Parámetros (bytes) |")
    lines.append("|---|---|---|---|---|")
    for m_name, m_data in models.items():
        eff = m_data["efficiency"]
        lines.append(
            f"| `{m_name}` | {eff['train_time_ms']['mean']:.2f} ± {eff['train_time_ms']['std']:.2f} | "
            f"{eff['infer_total_ms']['mean']:.2f} ± {eff['infer_total_ms']['std']:.2f} | "
            f"{eff['infer_per_query_ms']['mean']:.4f} ± {eff['infer_per_query_ms']['std']:.4f} | "
            f"{int(eff['param_bytes']['mean'])} |"
        )
    lines.append("")
    return "\n".join(lines)


def run_offline_benchmark(
    *,
    dataset_path: str | None = None,
    seeds: list[int] | None = None,
    n_students: int = 60,
    n_kcs: int = 8,
    max_students: int | None = None,
) -> dict[str, Any]:
    """Execute full multi-seed leakage-free benchmark and return structured report."""
    seed_list = seeds or [42, 101, 2026]
    per_seed_records: list[dict[str, Any]] = []
    event_counts: list[int] = []

    preloaded_events: list[EvalInteraction] | None = None
    if dataset_path:
        preloaded_events = load_public_kt_dataset(dataset_path, max_students=max_students)
        data_origin = "public_kt_dataset"
        data_note = f"Loaded from {dataset_path}"
    else:
        data_origin = "synthetic_probe"
        data_note = (
            "Controlled longitudinal synthetic probe (NOT empirical real-student evidence)"
        )

    for seed in seed_list:
        events = (
            preloaded_events
            if preloaded_events is not None
            else generate_longitudinal_synthetic_probe(
                seed=seed,
                n_students=n_students,
                n_kcs=n_kcs,
            )
        )
        event_counts.append(len(events))
        train_ev, cal_ev, test_ev = split_students_disjoint(events, seed=seed)

        for model in build_benchmark_models():
            preds, train_ms, infer_ms = evaluate_walk_forward(
                model=model,
                train_events=train_ev,
                cal_events=cal_ev,
                test_events=test_ev,
            )
            slices = summarize_predictions_by_slice(preds)
            per_seed_records.append(
                {
                    "seed": seed,
                    "model_name": model.name,
                    "supports_time_decay": model.supports_time_decay,
                    "slices": {k: vars(v) for k, v in slices.items()},
                    "efficiency": {
                        "train_time_ms": round(train_ms, 3),
                        "infer_total_ms": round(infer_ms, 3),
                        "infer_per_query_ms": round(infer_ms / max(1, len(preds)), 5),
                        "param_bytes": model.parameter_size_bytes(),
                    },
                }
            )

    summary = _aggregate_seed_runs(per_seed_records)
    return {
        "metadata": {
            "data_origin": data_origin,
            "data_note": data_note,
            "seeds": seed_list,
            "total_events_mean": round(float(np.mean(event_counts)), 1),
            "generated_at": datetime.now(UTC).isoformat(),
        },
        "summary": summary,
        "per_seed": per_seed_records,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run leakage-free offline retention evaluation benchmark."
    )
    parser.add_argument(
        "--dataset-path",
        default=None,
        help="Optional path to public KT CSV/Parquet with columns: student_id,question_id,kc_id,correct,timestamp",
    )
    parser.add_argument(
        "--seeds",
        type=int,
        nargs="+",
        default=[42, 101, 2026],
        help="Deterministic random seeds.",
    )
    parser.add_argument("--n-students", type=int, default=60, help="Students in synthetic probe.")
    parser.add_argument("--n-kcs", type=int, default=8, help="KCs in synthetic probe.")
    parser.add_argument(
        "--max-students",
        type=int,
        default=None,
        help="Optional cap on students when loading large public CSV/Parquet datasets.",
    )
    parser.add_argument(
        "--output-dir",
        default="ml/evaluation/results",
        help="Directory to write benchmark_summary.json and benchmark_summary.md.",
    )
    args = parser.parse_args()

    report = run_offline_benchmark(
        dataset_path=args.dataset_path,
        seeds=args.seeds,
        n_students=args.n_students,
        n_kcs=args.n_kcs,
        max_students=args.max_students,
    )
    md = render_markdown_report(report)

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / "benchmark_summary.json"
    md_path = out_dir / "benchmark_summary.md"
    json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    md_path.write_text(md, encoding="utf-8")

    print(f"Wrote {json_path} and {md_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
