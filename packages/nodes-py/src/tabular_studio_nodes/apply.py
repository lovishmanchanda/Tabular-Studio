"""Applies a trained pipeline to rows it has never seen: the new file, or one row typed into a form.

Everything the steps learned from the training rows (fill values, category lists, scaling,
bin edges, chosen columns) is already stored with each fitted step, so nothing here learns. The
steps that only make sense for the training data (removing duplicates, filtering rows, the split)
are skipped, because new rows must be predicted as they come.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from .steps_data import load_csv, load_params
from .registry import resolve_params
from .spreadsheet import settle

#: Steps that clean or reshape the training data and must not touch rows to be predicted.
TRAINING_ONLY = {"load_csv", "drop_duplicates", "filter_rows", "split"}
LEARNED = {"impute", "handle_outliers", "encode", "scale", "select_features", "reduce_dimensions", "derive_feature", "custom_code"}
AFTER_PREPARATION = {"model", "tune", "validate", "stability_check", "test", "export_model"}


def prepared_nodes(pipeline: dict) -> list[dict]:
    """The preparation steps, in order, up to the model."""
    out = []
    for node in pipeline["nodes"]:
        if node["type"] in AFTER_PREPARATION:
            break
        out.append(node)
    return out


def dropped_columns(pipeline: dict) -> set[str]:
    """Columns a step removes before the model."""
    return {c for node in prepared_nodes(pipeline) if node["type"] == "drop_columns" for c in resolve_params(node)["columns"]}


def required_columns(pipeline: dict) -> list[str]:
    """Columns a new file must contain: the features that are not dropped before the model."""
    dropped = dropped_columns(pipeline)
    return [c["name"] for c in pipeline["dataset"]["columns"] if c["role"] == "feature" and c["name"] not in dropped]


def prepare_new(pipeline: dict, fitted: dict[str, Any], frame: pd.DataFrame) -> pd.DataFrame:
    """Runs the learned preparation on new rows and returns what the model expects."""
    missing = [c for c in required_columns(pipeline) if c not in frame.columns]
    if missing:
        shown = ", ".join(f"'{m}'" for m in missing[:8])
        raise ValueError(f"E_MISSING_COLUMNS: the new data has no column {shown}" + (" and more" if len(missing) > 8 else ""))
    for node in prepared_nodes(pipeline):
        if node["type"] in TRAINING_ONLY:
            continue
        if node["type"] == "drop_columns":
            frame = frame.drop(columns=[c for c in resolve_params(node)["columns"] if c in frame.columns])
        elif node["id"] in fitted:
            frame = fitted[node["id"]].transform(frame, "predict")
        elif node["type"] in LEARNED:
            raise ValueError("E_RUN_NOT_LOADED: what a preparation step learned is missing for this run. Train it again")
    return frame


def read_new_file(pipeline: dict, source: Any) -> pd.DataFrame:
    """Reads a new file with the reading settings of the one the model was built from, where they fit.

    A model built from a spreadsheet can be given a CSV, and the other way round."""
    loader = next((n for n in pipeline["nodes"] if n["type"] == "load_csv"), {"type": "load_csv", "params": {}})
    given = {name: p["value"] for name, p in loader["params"].items() if name != "sampleRows"}
    settings, _ = settle(source, given)
    return load_csv(source, load_params(settings))


def row_frame(pipeline: dict, values: dict[str, Any]) -> pd.DataFrame:
    """One row from a form. Empty entries are missing values; numbers typed as text are read as numbers."""
    row: dict[str, Any] = {}
    for column in pipeline["dataset"]["columns"]:
        name = column["name"]
        value = values.get(name)
        if value is None or (isinstance(value, str) and value.strip() == ""):
            row[name] = np.nan
        elif column["dtype"] in ("int", "float") and isinstance(value, str):
            row[name] = float(value)
        else:
            row[name] = value
    frame = pd.DataFrame([row])
    for column in pipeline["dataset"]["columns"]:
        if column["dtype"] in ("int", "float"):
            frame[column["name"]] = pd.to_numeric(frame[column["name"]], errors="coerce")
        elif column["dtype"] == "datetime":
            frame[column["name"]] = pd.to_datetime(frame[column["name"]], errors="coerce")
    return frame


def predictions(model: Any, prepared: pd.DataFrame) -> pd.DataFrame:
    """The model's answer for each row: the prediction, and a share or score per class."""
    out = pd.DataFrame({"prediction": model.predict(prepared)})
    if model.task == "classification" and model.classes is not None:
        scores = model.scores(prepared)
        if scores is not None:
            kind = "probability" if hasattr(model.estimator, "predict_proba") else "score"
            if scores.ndim == 1:
                out[f"{kind}_{model.classes[1]}"] = scores
            else:
                for i, name in enumerate(model.classes):
                    out[f"{kind}_{name}"] = scores[:, i]
    return out
