"""Standardized dataset loader for offline retention evaluation.

Supports external public knowledge-tracing datasets (CSV / Parquet) with real
timestamps (`student_id, question_id, kc_id, correct, timestamp`) and enforces
strict pseudonymization (`student_id_pseudo`) and chronological batch ordering.
"""

from __future__ import annotations

import csv
import hashlib
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class EvalInteraction:
    """Normalized chronological interaction event for leakage-free walk-forward evaluation."""

    student_id_pseudo: str
    question_id: str
    kc_id: str
    correct: int  # 0 or 1
    timestamp: datetime
    kc_difficulty_prior: float = 0.50
    response_time_seconds: float = 15.0
    metadata: dict[str, Any] = field(default_factory=dict)


def pseudonymize_student_id(raw_id: str, salt: str = "plataformamicro-eval") -> str:
    """Deterministically pseudonymize external/raw student identifiers (SHA-256 prefix)."""
    if raw_id.startswith(("syn-", "std-", "pseudo-")):
        return raw_id
    digest = hashlib.sha256(f"{salt}:{raw_id}".encode()).hexdigest()[:16]
    return f"pseudo-{digest}"


def _parse_timestamp(raw: str | float | datetime) -> datetime:
    if isinstance(raw, datetime):
        return raw.astimezone(UTC) if raw.tzinfo else raw.replace(tzinfo=UTC)
    if isinstance(raw, (int, float)):
        return datetime.fromtimestamp(float(raw), tz=UTC)
    text = str(raw).strip()
    try:
        numeric = float(text)
        return datetime.fromtimestamp(numeric, tz=UTC)
    except ValueError:
        pass
    iso_text = text.replace("Z", "+00:00")
    dt = datetime.fromisoformat(iso_text)
    return dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)


def load_public_kt_dataset(
    path: str | Path,
    *,
    max_students: int | None = None,
    multi_kc_delimiter: str | None = ";",
) -> list[EvalInteraction]:
    """Load a public KT dataset (CSV or Parquet) into pseudonymized EvalInteraction records.

    Required columns: `student_id`, `question_id`, `kc_id`, `correct`, `timestamp`.
    Optional columns: `kc_difficulty_prior`, `response_time_seconds`.
    """
    file_path = Path(path)
    if not file_path.exists():
        raise FileNotFoundError(f"Dataset not found: {file_path}")

    rows: list[dict[str, Any]]
    if file_path.suffix.lower() == ".parquet":
        import pandas as pd

        df = pd.read_parquet(file_path)
        rows = df.to_dict(orient="records")
    elif file_path.suffix.lower() == ".csv":
        with file_path.open("r", encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
    else:
        raise ValueError(f"Unsupported dataset extension '{file_path.suffix}'. Use .csv or .parquet.")

    required = {"student_id", "question_id", "kc_id", "correct", "timestamp"}
    if rows and not required.issubset(rows[0].keys()):
        missing = sorted(required - set(rows[0].keys()))
        raise ValueError(f"Dataset missing required columns: {missing}")

    events: list[EvalInteraction] = []
    seen_students: set[str] = set()

    for row in rows:
        raw_sid = str(row["student_id"]).strip()
        pseudo_sid = pseudonymize_student_id(raw_sid)
        if (
            max_students is not None
            and pseudo_sid not in seen_students
            and len(seen_students) >= max_students
        ):
            continue
        seen_students.add(pseudo_sid)

        ts = _parse_timestamp(row["timestamp"])
        correct_val = 1 if int(float(row["correct"])) >= 1 else 0
        diff_prior = float(row.get("kc_difficulty_prior") or 0.50)
        rt_sec = max(0.1, float(row.get("response_time_seconds") or 15.0))
        raw_kcs = str(row["kc_id"]).strip()
        kc_list = (
            [k.strip() for k in raw_kcs.split(multi_kc_delimiter) if k.strip()]
            if multi_kc_delimiter and multi_kc_delimiter in raw_kcs
            else [raw_kcs]
        )

        for kc in kc_list:
            events.append(
                EvalInteraction(
                    student_id_pseudo=pseudo_sid,
                    question_id=str(row["question_id"]).strip(),
                    kc_id=kc,
                    correct=correct_val,
                    timestamp=ts,
                    kc_difficulty_prior=max(0.05, min(0.95, diff_prior)),
                    response_time_seconds=rt_sec,
                )
            )

    events.sort(key=lambda e: (e.student_id_pseudo, e.timestamp, e.question_id, e.kc_id))
    return events
