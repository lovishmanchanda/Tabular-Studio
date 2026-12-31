"""Applies a trained pipeline to rows it has never seen: the new file, or one row typed into a form.

Everything the steps learned from the training rows (fill values, category lists, scaling,
bin edges, chosen columns) is already stored with each fitted step, so nothing here learns. The
steps that only make sense for the training data (removing duplicates, filtering rows, the split)
are skipped, because new rows must be predicted as they come.
"""

from __future__ import annotations

import ast
from typing import Any

import numpy as np
import pandas as pd

from .cutoff import score_kind
from .dates import read_dates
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


def _columns_read(node: dict) -> set[str]:
    """Columns a step names when it makes something new out of them. Your own code names them in quotes."""
    params = resolve_params(node)
    if node["type"] == "derive_feature":
        return set(params["sourceColumns"])
    if node["type"] == "custom_code" and params["mode"] != "train":  # that mode leaves new rows as they are
        return {n.value for n in ast.walk(ast.parse(params["code"])) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
    return set()


def required_columns(pipeline: dict, own_code: bool = True) -> list[str]:
    """Columns a new file should contain, in the order of the file: the features that are not dropped, and
    any other column that a step reads, such as a date that was split into parts and then left out.
    `own_code` says whether to count the columns that only the user's own code names."""
    columns = pipeline["dataset"]["columns"]
    dropped: set[str] = set()
    read: set[str] = set()
    for node in prepared_nodes(pipeline):
        if node["type"] == "drop_columns":
            dropped.update(resolve_params(node)["columns"])
        elif own_code or node["type"] != "custom_code":
            read |= _columns_read(node) - dropped
    needed = read | {c["name"] for c in columns if c["role"] == "feature"} - dropped
    return [c["name"] for c in columns if c["name"] in needed and c["role"] != "target"]


def prepare_rows(pipeline: dict, fitted: dict[str, Any], frame: pd.DataFrame) -> tuple[pd.DataFrame, np.ndarray]:
    """Runs the learned preparation on rows. Own code may move them, so the second part says where each
    prepared row stood in `frame`, counted from 0."""
    # A column that only own code names is not insisted on: the code may well do without it.
    missing = [c for c in required_columns(pipeline, own_code=False) if c not in frame.columns]
    if missing:
        shown = ", ".join(f"'{m}'" for m in missing[:8])
        raise ValueError(f"E_MISSING_COLUMNS: the new data has no column {shown}" + (" and more" if len(missing) > 8 else ""))
    frame, places = frame.reset_index(drop=True), np.arange(len(frame))
    for node in prepared_nodes(pipeline):
        if node["type"] in TRAINING_ONLY:
            continue
        if node["type"] == "drop_columns":
            frame = frame.drop(columns=[c for c in resolve_params(node)["columns"] if c in frame.columns])
        elif node["id"] in fitted:
            before, frame = frame, fitted[node["id"]].transform(frame, "predict")
            if node["type"] == "custom_code":
                places = places[fitted[node["id"]].places(before, frame)]
        elif node["type"] in LEARNED:
            raise ValueError("E_RUN_NOT_LOADED: what a preparation step learned is missing for this run. Train it again")
    return frame, places


def prepare_new(pipeline: dict, fitted: dict[str, Any], frame: pd.DataFrame) -> pd.DataFrame:
    """New rows as the model expects them, in the order they came."""
    prepared, places = prepare_rows(pipeline, fitted, frame)
    return prepared.iloc[np.argsort(places)]


def read_new_file(pipeline: dict, source: Any) -> pd.DataFrame:
    """Reads a new file with the reading settings of the one the model was built from, where they fit.

    A model built from a spreadsheet can be given a CSV, and the other way round."""
    loader = next((n for n in pipeline["nodes"] if n["type"] == "load_csv"), {"type": "load_csv", "params": {}})
    given = {name: p["value"] for name, p in loader["params"].items() if name != "sampleRows"}
    settings, _ = settle(source, given)
    return load_csv(source, load_params(settings))


def row_frame(pipeline: dict, values: dict[str, Any], file: pd.DataFrame) -> pd.DataFrame:
    """One row from a form. Empty entries are missing values; numbers typed as text are read as numbers.

    A form writes every category as text. `file`, the one the model was trained on, says what the text
    stands for: a yes/no column with empty cells holds True and False, not their names. A date stays
    text, as it is in the file: the step that reads it knows how the file writes its dates."""
    row: dict[str, Any] = {}
    for column in pipeline["dataset"]["columns"]:
        name = column["name"]
        value = values.get(name)
        if value is None or (isinstance(value, str) and value.strip() == ""):
            row[name] = np.nan
        elif column["dtype"] in ("int", "float") and isinstance(value, str):
            row[name] = float(value)
        elif column["dtype"] == "category" and isinstance(value, str):
            row[name] = next((v for v in file[name].dropna().unique() if str(v) == value), value)
        else:
            row[name] = value
    frame = pd.DataFrame([row])
    for column in pipeline["dataset"]["columns"]:
        if column["dtype"] in ("int", "float"):
            frame[column["name"]] = pd.to_numeric(frame[column["name"]], errors="coerce")
        elif pd.api.types.is_datetime64_any_dtype(file[column["name"]]):  # read as dates when the file was opened
            frame[column["name"]] = read_dates(frame[column["name"]])
    return frame


def predictions(model: Any, prepared: pd.DataFrame) -> pd.DataFrame:
    """The model's answer for each row: the prediction, and a share or score per class."""
    out = pd.DataFrame({"prediction": model.predict(prepared)})
    if model.task == "classification" and model.classes is not None:
        scores = model.scores(prepared)
        if scores is not None:
            kind = score_kind(model)
            if scores.ndim == 1:
                out[f"{kind}_{model.classes[1]}"] = scores
            else:
                for i, name in enumerate(model.classes):
                    out[f"{kind}_{name}"] = scores[:, i]
    return out
