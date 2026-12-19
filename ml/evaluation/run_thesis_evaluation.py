"""CLI runner for Chapter V quasi-experimental thesis evaluation (HE1, HE2, HE3).

Reads CSV or JSON files exported by /api/v1/research/exports/* (zero PII)
and writes thesis_evaluation_report.json and thesis_evaluation_report.md.
"""

from __future__ import annotations

import argparse
import csv
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from ml.evaluation.data_loader import EvalInteraction
from ml.evaluation.models import (
    BaselineStandardBKT,
    BaselineStandardPFA,
    CalibratedDAS3HModel,
)
from ml.evaluation.protocol import OfflineRetentionEvaluatorModel
from ml.evaluation.thesis_stats import (
    evaluate_he2_retention_loss,
    evaluate_he3_relearning_effort,
    student_group_kfold_cv,
)


def _load_records(path: Path) -> list[dict[str, Any]]:
    suffix = path.suffix.lower()
    if suffix == ".json":
        payload = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(payload, dict) and isinstance(payload.get("rows"), list):
            return list(payload["rows"])
        if isinstance(payload, list):
            return list(payload)
        raise ValueError(f"Unsupported JSON structure in {path}")
    if suffix == ".csv":
        with path.open("r", encoding="utf-8", newline="") as fh:
            return list(csv.DictReader(fh))
    raise ValueError(f"Unsupported file format: {path.suffix} (expected .json or .csv)")


def _parse_bool(val: Any) -> int:
    if isinstance(val, bool):
        return 1 if val else 0
    s = str(val).strip().lower()
    return 1 if s in ("1", "true", "t", "yes") else 0


def _to_eval_interactions(rows: list[dict[str, Any]]) -> list[EvalInteraction]:
    interactions: list[EvalInteraction] = []
    for row in rows:
        sid = str(row.get("student_id_pseudo") or row.get("student_id") or "").strip()
        qid = str(row.get("question_id") or "").strip()
        kcid = str(row.get("knowledge_component_id") or row.get("kc_id") or "").strip()
        ts_raw = row.get("event_timestamp") or row.get("timestamp")
        if not (sid and qid and kcid and ts_raw):
            continue
        if isinstance(ts_raw, (int, float)):
            ts = datetime.fromtimestamp(float(ts_raw), tz=UTC)
        elif isinstance(ts_raw, datetime):
            ts = ts_raw if ts_raw.tzinfo is not None else ts_raw.replace(tzinfo=UTC)
        else:
            ts_str = str(ts_raw).strip()
            try:
                ts = datetime.fromtimestamp(float(ts_str), tz=UTC)
            except ValueError:
                parsed = datetime.fromisoformat(ts_str)
                ts = parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
        diff = float(row.get("question_difficulty_prior") or 0.50)
        rt = float(row.get("response_time_seconds") or 15.0)
        interactions.append(
            EvalInteraction(
                student_id_pseudo=sid,
                question_id=qid,
                kc_id=kcid,
                correct=_parse_bool(row.get("is_correct", row.get("correct"))),
                timestamp=ts,
                kc_difficulty_prior=diff,
                response_time_seconds=rt,
            )
        )
    return interactions


def _fmt(val: float | None, digits: int = 4) -> str:
    return "—" if val is None else f"{val:.{digits}f}"


def render_markdown_report(report: dict[str, Any]) -> str:
    lines: list[str] = [
        "# Reporte Estadístico Cuasiexperimental (Capítulo V)",
        "",
        f"**Generado (UTC):** `{report['generated_at']}`  ",
        "**Protección de datos:** Solo identificadores seudonimizados (`student_id_pseudo`). Sin PII.",
        "",
    ]

    he1 = report.get("he1")
    if he1:
        lines.extend(
            [
                "## HE1 — Desempeño Predictivo (Validación Cruzada por Estudiante)",
                "",
                f"- **Folds:** {he1['n_splits']} (`zero_student_leakage_verified = {he1['zero_student_leakage_verified']}`)",
                f"- **Estudiantes:** {he1['total_students']} · **Eventos:** {he1['total_events']}",
                "",
                "| Modelo | AUC-ROC (OOF) | AUC Media ± DE | Brier (OOF) | ECE (OOF) | Log-Loss |",
                "|---|---:|---:|---:|---:|---:|",
            ]
        )
        for name, m in he1["models"].items():
            oof = m["oof_metrics"]
            auc_str = f"{_fmt(m['auc_mean'])} ± {_fmt(m['auc_sd'])}"
            lines.append(
                f"| `{name}` | {_fmt(oof['roc_auc'])} | {auc_str} | {_fmt(oof['brier_score'])} | {_fmt(oof['ece'])} | {_fmt(oof['log_loss'])} |"
            )

        if he1.get("delong_comparisons"):
            lines.extend(
                [
                    "",
                    "### Comparación pareada DeLong (ROC-AUC)",
                    "",
                    "| Modelo A | Modelo B | ΔAUC | SE | z | p-valor | IC 95% |",
                    "|---|---|---:|---:|---:|---:|---:|",
                ]
            )
            for c in he1["delong_comparisons"]:
                lines.append(
                    f"| `{c['model_a']}` | `{c['model_b']}` | {_fmt(c['auc_diff'])} | {_fmt(c['se_diff'])} | {_fmt(c['z_stat'], 3)} | {_fmt(c['p_value'])} | [{_fmt(c['ci_95_low'])}, {_fmt(c['ci_95_high'])}] |"
                )
        lines.append("")

    for section_key, title in [
        ("he2", "## HE2 — Pérdida de Retención (GE vs GC)"),
        ("he3", "## HE3 — Esfuerzo de Reaprendizaje (Nelson, GE vs GC)"),
    ]:
        sec = report.get(section_key)
        if not sec:
            continue
        lines.extend([title, ""])
        if section_key == "he3":
            if sec.get("relative_time_savings_percent") is not None:
                lines.append(f"- **Ahorro relativo de tiempo:** {sec['relative_time_savings_percent']}%")
            if sec.get("relative_attempts_savings_percent") is not None:
                lines.append(f"- **Ahorro relativo de intentos:** {sec['relative_attempts_savings_percent']}%")
            lines.append("")
        lines.extend(
            [
                "| Métrica | GE n | GE Media ± DE | GC n | GC Media ± DE | Test recomendado | t (p) | d / g | U (p) | r | Alerta n<15 |",
                "|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---|",
            ]
        )
        for key, c in sec["comparisons"].items():
            ge = c["experimental"]
            gc = c["control"]
            par = c["parametric"]
            nonp = c["non_parametric"]
            warn = "Sí" if c["low_sample_warning"] else "No"
            lines.append(
                f"| `{key}` | {ge['n']} | {_fmt(ge['mean'], 2)} ± {_fmt(ge['sd'], 2)} | "
                f"{gc['n']} | {_fmt(gc['mean'], 2)} ± {_fmt(gc['sd'], 2)} | `{c['recommended_test']}` | "
                f"{_fmt(par['t_stat'], 2)} ({_fmt(par['p_value'])}) | {_fmt(par['cohens_d'], 2)} / {_fmt(par['hedges_g'], 2)} | "
                f"{_fmt(nonp['u_stat'], 1)} ({_fmt(nonp['p_value'])}) | {_fmt(nonp['rosenthal_r'], 2)} | {warn} |"
            )
        lines.append("")

    return "\n".join(lines).strip() + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Evaluate HE1, HE2, and HE3 from pseudonymized research exports.")
    parser.add_argument("--interaction-logs", type=Path, default=None, help="CSV/JSON export of view_research_interaction_logs")
    parser.add_argument("--retention-summary", type=Path, default=None, help="CSV/JSON export of /research/exports/retention-summary")
    parser.add_argument("--n-splits", type=int, default=5, help="Number of student-grouped CV folds (default: 5)")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for reproducibility")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("ml/evaluation/results/thesis"),
        help="Output directory for JSON and Markdown reports",
    )
    args = parser.parse_args(argv)

    if args.interaction_logs is None and args.retention_summary is None:
        parser.error("Provide at least --interaction-logs or --retention-summary.")

    report: dict[str, Any] = {
        "generated_at": datetime.now(UTC).isoformat(),
        "pii_stripped": True,
    }

    if args.interaction_logs is not None:
        raw_logs = _load_records(args.interaction_logs)
        interactions = _to_eval_interactions(raw_logs)
        factories: dict[str, Callable[[], OfflineRetentionEvaluatorModel]] = {
            "Calibrated-DAS3H": lambda: CalibratedDAS3HModel(),
            "Standard-PFA": lambda: BaselineStandardPFA(),
            "Standard-BKT": lambda: BaselineStandardBKT(),
        }
        he1_res = student_group_kfold_cv(
            interactions,
            factories,
            n_splits=args.n_splits,
            seed=args.seed,
            reference_model_name="Calibrated-DAS3H",
        )
        report["he1"] = he1_res.to_dict()

    if args.retention_summary is not None:
        ret_rows = _load_records(args.retention_summary)
        report["he2"] = evaluate_he2_retention_loss(ret_rows)
        report["he3"] = evaluate_he3_relearning_effort(ret_rows)

    args.output_dir.mkdir(parents=True, exist_ok=True)
    json_path = args.output_dir / "thesis_evaluation_report.json"
    md_path = args.output_dir / "thesis_evaluation_report.md"

    json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    md_path.write_text(render_markdown_report(report), encoding="utf-8")
    print(f"Reports written to {json_path} and {md_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
