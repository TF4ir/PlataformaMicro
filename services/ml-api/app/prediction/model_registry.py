"""Model Registry and Artifact Loader for Retention Inference.

Addresses Section 4.4 and 4.5 of TASK M5.3:
Enforces decoupled loading of versioned model artifacts and strict production guards
against using uncalibrated synthetic models on real students.
"""

from __future__ import annotations

import json
import logging
import math
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# Ensure monorepo root is on sys.path for ml.* package discovery
_curr = Path(__file__).resolve().parent
_repo_root = next((p for p in [_curr, *_curr.parents] if (p / "ml").is_dir()), None)
if _repo_root is not None and str(_repo_root) not in sys.path:
    sys.path.insert(0, str(_repo_root))

from ml.src.baselines.hlr_model import HalfLifeRegressionModel
from ml.src.das3h.model import CalibratedDAS3HModel
from ml.src.models.base import TemporalRetentionModel

from app.core.config import settings
from app.schemas.prediction import ModelAvailabilityStatus

__all__ = [
    "CalibratedDAS3HModel",
    "ModelArtifactMetadata",
    "RetentionModelRegistry",
    "resolve_artifacts_dir",
]

logger = logging.getLogger(__name__)


def resolve_artifacts_dir(explicit_path: Path | str | None = None) -> Path:
    """Resolve the directory containing model artifacts safely across environments.

    Precedence order:
    1. Explicit path parameter (if provided).
    2. MODEL_ARTIFACTS_DIR environment variable or application setting.
    3. Ascending directory search from current file for an 'ml/artifacts' directory.
    4. Ascending directory search from current working directory (CWD) for 'ml/artifacts'.
    5. Fallback candidate within container environments (/app/ml/artifacts).
    6. Default fallback adjacent to current file with a clear log warning.

    Validates existence, usability, and logs actionable diagnostics if artifacts are not found.
    Never uses hardcoded Path.parents indices, preventing IndexError inside containers.
    """
    if explicit_path is not None and str(explicit_path).strip():
        p = Path(str(explicit_path).strip()).resolve()
        if not p.is_dir():
            logger.warning(
                "Explicitly configured artifacts directory does not exist or is not a directory: %s",
                p,
            )
        return p

    raw_env_dir = os.environ.get("MODEL_ARTIFACTS_DIR") or getattr(settings, "MODEL_ARTIFACTS_DIR", None)
    if raw_env_dir and str(raw_env_dir).strip():
        p = Path(str(raw_env_dir).strip()).resolve()
        if not p.is_dir():
            logger.warning(
                "MODEL_ARTIFACTS_DIR setting (%s) does not exist or is not a directory.",
                p,
            )
        return p

    curr = Path(__file__).resolve().parent
    for ancestor in [curr, *curr.parents]:
        candidate = ancestor / "ml" / "artifacts"
        if candidate.is_dir():
            return candidate

    cwd = Path.cwd().resolve()
    for ancestor in [cwd, *cwd.parents]:
        candidate = ancestor / "ml" / "artifacts"
        if candidate.is_dir():
            return candidate

    container_fallback = Path("/app/ml/artifacts")
    if container_fallback.is_dir():
        return container_fallback

    # Final fallback if directory structure cannot be resolved
    fallback = curr / "artifacts"
    logger.warning(
        "Could not automatically locate 'ml/artifacts' directory in any parent of %s or %s. "
        "Defaulting to %s",
        curr,
        cwd,
        fallback,
    )
    return fallback


@dataclass
class ModelArtifactMetadata:
    """Lineage and provenance metadata accompanying frozen retention models."""

    model_name: str
    model_version: str
    data_origin: str  # "empirical", "synthetic_probe_prior", or "synthetic"
    training_timestamp: str
    feature_schema_version: str
    is_empirically_validated: bool
    evaluation_metrics: dict[str, Any]
    architecture: str = "calibrated_das3h"
    training_data_origin: str = "synthetic_probe_prior"
    requires_empirical_recalibration: bool = True
    course_decay_overrides: dict[str, float] = field(default_factory=dict)
    platt_a: float = 1.0
    platt_b: float = 0.0
    weights_file: str = "weights.json"


_ALLOWED_PRODUCTION_ORIGINS = {"empirical", "synthetic_probe_prior"}


def _as_finite_float(val: Any, field_name: str) -> float:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        raise TypeError(f"Field '{field_name}' must be a numeric float, got {type(val).__name__}")
    out = float(val)
    if not math.isfinite(out):
        raise ValueError(f"Field '{field_name}' must be finite, got {val!r}")
    return out


def _validate_float_vector(
    val: Any,
    field_name: str,
    expected_len: int,
    *,
    min_val: float | None = None,
    max_val: float | None = None,
) -> list[float]:
    if not isinstance(val, list) or len(val) != expected_len:
        raise ValueError(f"Field '{field_name}' must be a list of length {expected_len}")
    result: list[float] = []
    for idx, item in enumerate(val):
        num = _as_finite_float(item, f"{field_name}[{idx}]")
        if min_val is not None and num < min_val:
            raise ValueError(f"Field '{field_name}[{idx}]' must be >= {min_val}, got {num}")
        if max_val is not None and num > max_val:
            raise ValueError(f"Field '{field_name}[{idx}]' must be <= {max_val}, got {num}")
        result.append(num)
    return result


def _validate_course_overrides(val: Any, field_name: str) -> dict[str, float]:
    if not isinstance(val, dict):
        raise TypeError(f"Field '{field_name}' must be an object mapping course keys to floats")
    overrides: dict[str, float] = {}
    for k, v in val.items():
        if not isinstance(k, str) or not k.strip():
            raise ValueError(f"Field '{field_name}' contains an invalid non-string or empty key: {k!r}")
        num = _as_finite_float(v, f"{field_name}[{k!r}]")
        if num <= 0.0:
            raise ValueError(f"Field '{field_name}[{k!r}]' must be > 0.0, got {num}")
        overrides[k] = num
    return overrides


def _load_and_validate_artifact(active_dir: Path, metadata_file: Path) -> tuple[CalibratedDAS3HModel, ModelArtifactMetadata]:
    """Read and strictly validate serialized JSON metadata and model weights."""
    with open(metadata_file, encoding="utf-8") as f:
        meta_dict = json.load(f)
    if not isinstance(meta_dict, dict):
        raise TypeError("metadata.json must contain a JSON object")

    required_meta = (
        "model_version",
        "architecture",
        "training_data_origin",
        "requires_empirical_recalibration",
        "platt_a",
        "platt_b",
        "course_decay_overrides",
    )
    missing_meta = [k for k in required_meta if k not in meta_dict]
    if missing_meta:
        raise ValueError(f"metadata.json missing required schema keys: {missing_meta}")

    model_version = meta_dict["model_version"]
    architecture = meta_dict["architecture"]
    training_data_origin = meta_dict["training_data_origin"]
    if not isinstance(model_version, str) or not model_version.strip():
        raise ValueError("metadata.json field 'model_version' must be a non-empty string")
    if architecture != "calibrated_das3h":
        raise ValueError(f"Unsupported model architecture '{architecture}'; expected 'calibrated_das3h'")
    if not isinstance(training_data_origin, str) or not training_data_origin.strip():
        raise ValueError("metadata.json field 'training_data_origin' must be a non-empty string")
    if not isinstance(meta_dict["requires_empirical_recalibration"], bool):
        raise TypeError("metadata.json field 'requires_empirical_recalibration' must be a boolean")

    meta_platt_a = _as_finite_float(meta_dict["platt_a"], "metadata.platt_a")
    if meta_platt_a <= 0.0:
        raise ValueError("metadata.platt_a must be > 0.0")
    meta_platt_b = _as_finite_float(meta_dict["platt_b"], "metadata.platt_b")
    meta_course_overrides = _validate_course_overrides(
        meta_dict["course_decay_overrides"],
        "metadata.course_decay_overrides",
    )

    weights_filename = str(meta_dict.get("weights_file", "weights.json")).strip() or "weights.json"
    weights_path = (active_dir / weights_filename).resolve()
    if weights_path.parent != active_dir.resolve() or not weights_path.is_file():
        raise ValueError(f"Invalid or missing weights file at {weights_path}")

    with open(weights_path, encoding="utf-8") as f:
        weights_dict = json.load(f)
    if not isinstance(weights_dict, dict):
        raise TypeError("weights.json must contain a JSON object")

    required_weights = (
        "intercept",
        "alpha_weights",
        "beta_weights",
        "w_success_log",
        "w_failure_log",
        "w_spaced",
        "decay_gamma",
        "spacing_stability_gain",
        "w_kc_diff",
        "platt_a",
        "platt_b",
        "course_decay_overrides",
    )
    missing_weights = [k for k in required_weights if k not in weights_dict]
    if missing_weights:
        raise ValueError(f"weights.json missing required parameters: {missing_weights}")

    intercept = _as_finite_float(weights_dict["intercept"], "weights.intercept")
    alpha_weights = _validate_float_vector(weights_dict["alpha_weights"], "weights.alpha_weights", 5, min_val=0.0)
    beta_weights = _validate_float_vector(weights_dict["beta_weights"], "weights.beta_weights", 5, max_val=0.0)
    w_success_log = _as_finite_float(weights_dict["w_success_log"], "weights.w_success_log")
    w_failure_log = _as_finite_float(weights_dict["w_failure_log"], "weights.w_failure_log")
    if w_failure_log > 0.0:
        raise ValueError(f"weights.w_failure_log must be <= 0.0, got {w_failure_log}")
    w_spaced = _as_finite_float(weights_dict["w_spaced"], "weights.w_spaced")
    decay_gamma = _as_finite_float(weights_dict["decay_gamma"], "weights.decay_gamma")
    if decay_gamma <= 0.0:
        raise ValueError(f"weights.decay_gamma must be > 0.0, got {decay_gamma}")
    spacing_stability_gain = _as_finite_float(
        weights_dict["spacing_stability_gain"],
        "weights.spacing_stability_gain",
    )
    w_kc_diff = _as_finite_float(weights_dict["w_kc_diff"], "weights.w_kc_diff")
    platt_a = _as_finite_float(weights_dict["platt_a"], "weights.platt_a")
    if platt_a <= 0.0:
        raise ValueError(f"weights.platt_a must be > 0.0, got {platt_a}")
    platt_b = _as_finite_float(weights_dict["platt_b"], "weights.platt_b")
    weights_course_overrides = _validate_course_overrides(
        weights_dict["course_decay_overrides"],
        "weights.course_decay_overrides",
    )

    merged_overrides = {**meta_course_overrides, **weights_course_overrides}
    eval_metrics = meta_dict.get("offline_metrics", meta_dict.get("evaluation_metrics", {}))
    if not isinstance(eval_metrics, dict):
        eval_metrics = {}

    data_origin = str(meta_dict.get("data_origin") or training_data_origin)
    meta = ModelArtifactMetadata(
        model_name=str(meta_dict.get("model_name", "Calibrated-DAS3H")),
        model_version=model_version,
        data_origin=data_origin,
        training_timestamp=str(meta_dict.get("training_timestamp", "")),
        feature_schema_version=str(meta_dict.get("feature_schema_version", "2.0.0")),
        is_empirically_validated=bool(meta_dict.get("is_empirically_validated", training_data_origin == "empirical")),
        evaluation_metrics=eval_metrics,
        architecture=architecture,
        training_data_origin=training_data_origin,
        requires_empirical_recalibration=meta_dict["requires_empirical_recalibration"],
        course_decay_overrides=merged_overrides,
        platt_a=platt_a if platt_a is not None else meta_platt_a,
        platt_b=platt_b if platt_b is not None else meta_platt_b,
        weights_file=weights_filename,
    )

    loaded_model = CalibratedDAS3HModel(
        intercept=intercept,
        alpha_weights=alpha_weights,
        beta_weights=beta_weights,
        w_success_log=w_success_log,
        w_failure_log=w_failure_log,
        w_spaced=w_spaced,
        decay_gamma=decay_gamma,
        spacing_stability_gain=spacing_stability_gain,
        w_kc_diff=w_kc_diff,
        platt_a=platt_a,
        platt_b=platt_b,
        course_decay_overrides=merged_overrides,
        version=model_version,
    )
    return loaded_model, meta


class RetentionModelRegistry:
    """Manages frozen model artifacts and enforces environment safety boundaries."""

    def __init__(self, artifacts_dir: Path | str | None = None) -> None:
        self.artifacts_dir = resolve_artifacts_dir(artifacts_dir)
        self._cached_model: TemporalRetentionModel | None = None
        self._cached_metadata: ModelArtifactMetadata | None = None

        # Validate that the selected artifacts path exists and is usable
        if not self.artifacts_dir.exists():
            logger.warning(
                "Model artifacts directory does not exist: %s. Models will not be loaded from disk.",
                self.artifacts_dir,
            )
        elif not self.artifacts_dir.is_dir():
            logger.warning(
                "Model artifacts path exists but is not a directory: %s",
                self.artifacts_dir,
            )
        elif not os.access(self.artifacts_dir, os.R_OK):
            logger.warning(
                "Model artifacts directory is not readable (check file permissions): %s",
                self.artifacts_dir,
            )
        else:
            logger.info("Model registry initialized with artifacts directory: %s", self.artifacts_dir)

    def _status_for_metadata(
        self, meta: ModelArtifactMetadata
    ) -> ModelAvailabilityStatus | None:
        """Resolve ModelAvailabilityStatus, returning None when production rejects uncalibrated artifacts."""
        origin = meta.training_data_origin
        if settings.ENVIRONMENT == "production" and origin not in _ALLOWED_PRODUCTION_ORIGINS:
            return None
        if origin == "empirical" and not meta.requires_empirical_recalibration:
            return ModelAvailabilityStatus.EMPIRICAL_MODEL_READY
        return ModelAvailabilityStatus.SYNTHETIC_TEST_MODE

    def get_active_model(
        self,
        allow_synthetic_in_dev: bool = True,
    ) -> tuple[TemporalRetentionModel | None, ModelArtifactMetadata | None, ModelAvailabilityStatus]:
        """Load and return the active retention model, validating environment constraints.

        In production (settings.ENVIRONMENT == "production"):
        - Loads validated calibrated JSON artifacts whose training_data_origin is
          'empirical' (EMPIRICAL_MODEL_READY) or 'synthetic_probe_prior' (SYNTHETIC_TEST_MODE).
        - Rejects uncalibrated 'synthetic' markers or invalid/missing artifacts with
          INSUFFICIENT_EMPIRICAL_DATA so callers degrade cleanly to rule_based_fallback.

        In development / test:
        - Loads active artifact if present and valid; otherwise falls back to HLR test mode
          when allow_synthetic_in_dev is True.
        """
        # Return cached model if already initialized
        if self._cached_model is not None and self._cached_metadata is not None:
            cached_status = self._status_for_metadata(self._cached_metadata)
            if cached_status is None:
                return None, None, ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA
            return self._cached_model, self._cached_metadata, cached_status

        # Search for frozen models on disk
        active_dir = self.artifacts_dir / "active_model"
        metadata_file = active_dir / "metadata.json"
        if metadata_file.exists():
            try:
                loaded_model, meta = _load_and_validate_artifact(active_dir, metadata_file)
                status = self._status_for_metadata(meta)
                if status is None:
                    logger.warning(
                        "Active model metadata at %s has training_data_origin='%s' which is rejected in production. "
                        "Declaring INSUFFICIENT_EMPIRICAL_DATA.",
                        metadata_file,
                        meta.training_data_origin,
                    )
                    return None, None, ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA

                self._cached_model = loaded_model
                self._cached_metadata = meta

                logger.info(
                    "Loaded active model artifact: %s v%s (arch=%s, origin=%s, status=%s, recalibrate=%s)",
                    meta.model_name,
                    meta.model_version,
                    meta.architecture,
                    meta.training_data_origin,
                    status.value,
                    meta.requires_empirical_recalibration,
                )
                return loaded_model, meta, status
            except (OSError, TypeError, ValueError, KeyError, json.JSONDecodeError) as exc:
                logger.warning(
                    "Failed to validate or load model artifact from %s (%s); degrading to fallback.",
                    active_dir,
                    exc,
                )
                fallback_status = (
                    ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA
                    if settings.ENVIRONMENT == "production"
                    else ModelAvailabilityStatus.MODEL_UNAVAILABLE
                )
                return None, None, fallback_status

        # No frozen model found on disk - inform clearly via structured logging
        if settings.ENVIRONMENT == "production":
            logger.warning(
                "Active model artifact not found at %s. Production environment requires calibrated artifact; "
                "declaring INSUFFICIENT_EMPIRICAL_DATA.",
                metadata_file,
            )
            return None, None, ModelAvailabilityStatus.INSUFFICIENT_EMPIRICAL_DATA

        # In dev/test: instantiate default test model if permitted
        if allow_synthetic_in_dev:
            logger.info(
                "Active model artifact not found at %s. Falling back to synthetic HLR model for dev/test execution.",
                metadata_file,
            )
            meta = ModelArtifactMetadata(
                model_name="Half-Life-Regression",
                model_version="1.1.0-dev",
                data_origin="synthetic",
                training_timestamp="2026-11-03T00:00:00Z",
                feature_schema_version="1.0.0",
                is_empirically_validated=False,
                evaluation_metrics={"note": "Default dev test mode"},
                architecture="half_life_regression",
                training_data_origin="synthetic",
                requires_empirical_recalibration=True,
            )
            fallback_model: TemporalRetentionModel = HalfLifeRegressionModel(version=meta.model_version)
            self._cached_model = fallback_model
            self._cached_metadata = meta
            return fallback_model, meta, ModelAvailabilityStatus.SYNTHETIC_TEST_MODE

        logger.warning(
            "Active model artifact not found at %s and synthetic mode disabled; declaring MODEL_UNAVAILABLE.",
            metadata_file,
        )
        return None, None, ModelAvailabilityStatus.MODEL_UNAVAILABLE
