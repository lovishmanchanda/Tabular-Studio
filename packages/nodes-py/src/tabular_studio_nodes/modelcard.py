"""A short, plain description of a model: what data it learned from, how it was prepared, how well
it did, and where to be careful. Written as Markdown so it reads anywhere."""

from __future__ import annotations

from typing import Any

import pandas as pd

from .apply import required_columns
from .cutoff import card_lines
from .registry import load_registry, resolve_params

SMALL_DATA = 500
FEW_VALIDATION = 50
RARE_CLASS = 0.10
MISSING_COLUMN = 0.20
BIG_GAP = 0.10  # a test score this much (relative) worse than the validation score is called out


def data_quality(frame: pd.DataFrame, classes: str | None) -> dict[str, Any]:
    """The state of the file as it was read: how complete it is, repeats, constant columns, and the balance of `classes`, the column of classes to predict if there is one."""
    rows, columns = len(frame), frame.shape[1]
    missing = frame.isna().sum()
    out: dict[str, Any] = {
        "rows": rows,
        "columns": columns,
        "missingCells": int(missing.sum()),
        "missingShare": float(missing.sum() / max(1, rows * columns)),
        "columnsWithMissing": [{"column": c, "share": float(v / max(1, rows))} for c, v in missing.sort_values(ascending=False).items() if v > 0],
        "duplicateRows": int(frame.duplicated().sum()) if rows else 0,
        "constantColumns": [c for c in frame.columns if frame[c].nunique(dropna=False) <= 1],
        "classShares": None,
    }
    if classes and classes in frame.columns and not pd.api.types.is_float_dtype(frame[classes]) and frame[classes].nunique() <= 30:
        out["classShares"] = {str(k): float(v) for k, v in frame[classes].value_counts(normalize=True, dropna=True).items()}
    return out


LABELS = {"rmse": "RMSE", "mae": "MAE", "mape": "MAPE", "r2": "R²", "accuracy": "Accuracy", "f1": "F1", "precision": "Precision",
          "recall": "Recall", "roc_auc": "ROC AUC", "pr_auc": "PR AUC", "log_loss": "Log loss"}


def _label(name: str) -> str:
    return LABELS.get(name, name)


def _number(value: Any) -> str:
    return "n/a" if not isinstance(value, (int, float)) else f"{value:.4g}"


def _scores(title: str, scores: dict[str, Any] | None) -> list[str]:
    if not scores:
        return []
    return [f"**{title}**", "", "| Score | Value |", "|---|---|", *[f"| {_label(name)} | {_number(v)} |" for name, v in scores.items()], ""]


AS_WRITTEN = {"onehot": "one-hot", "minmax": "min-max", "tfidf": "TF-IDF", "kfold": "k-fold", "stratified_kfold": "stratified k-fold"}


def describe_step(node: dict) -> str:
    spec = load_registry()["nodes"][node["type"]]
    p = resolve_params(node)
    detail = []
    for name in ("algorithm", "strategy", "method", "kind", "columns", "newName"):
        value = p.get(name)
        if value not in (None, [], ""):
            names = name in ("columns", "newName")  # the user's own words, which stay as they are
            detail.append(", ".join(map(str, value)) if isinstance(value, list) else str(value) if names else AS_WRITTEN.get(value, value.replace("_", " ")))
    return f"{spec['label']}" + (f" ({'; '.join(detail[:3])})" if detail else "")


def describe_steps(pipeline: dict) -> list[str]:
    """How the data was prepared and the model made, one line for each step, in order."""
    return [describe_step(n) for n in pipeline["nodes"] if n["type"] not in ("test", "export_model")]


def limits(pipeline: dict, run: dict, quality: dict | None, counts: dict[str, int] | None) -> list[str]:
    out = []
    rows = (quality or {}).get("rows") or (run.get("dataset") or {}).get("rows") or 0
    if rows and rows < SMALL_DATA:
        out.append(f"The file has only {rows} rows, so the scores can change by several points with a different split.")
    in_rounds = (run.get("metrics") or {}).get("folds")  # then the training rows were used to compare models
    if counts and not in_rounds and 0 < counts.get("validation", 0) < FEW_VALIDATION:
        out.append(f"Only {counts['validation']} rows were used to compare models, so small differences between models mean little.")
    shares = (quality or {}).get("classShares")
    if shares and min(shares.values()) < RARE_CLASS:
        rare = min(shares, key=shares.get)  # type: ignore[arg-type]
        out.append(f"The class '{rare}' is only {shares[rare]:.0%} of the rows. Check its own scores, not just the overall one.")
    needed = required_columns(pipeline, own_code=False)
    for item in [i for i in (quality or {}).get("columnsWithMissing", []) if i["column"] in needed][:8]:
        if item["share"] > MISSING_COLUMN:
            out.append(f"'{item['column']}' is empty in {item['share']:.0%} of the rows. Predictions for rows with that gap lean on the fill value.")
    test, metric = (run.get("metrics") or {}).get("test"), run.get("primaryMetric")
    validation = {**((run.get("metrics") or {}).get("validation") or {}), **((run.get("cutoff") or {}).get("scores") or {})}
    if test and validation and metric in test and metric in validation and validation[metric]:
        a, b = test[metric], validation[metric]
        worse = (a > b) if metric in ("rmse", "mae", "mape", "log_loss") else (a < b)
        if worse and abs(a - b) / abs(b) > BIG_GAP:
            out.append(f"The test score ({_number(a)}) is clearly worse than the validation score ({_number(b)}). Expect new data to score nearer the test score.")
    out.append("It is only reliable for data that looks like the rows it learned from: the same columns, meanings and ranges.")
    out.append("No check was made of how it performs for different groups of people. Do that before using it where fairness matters.")
    return out


def model_card(pipeline: dict, run: dict, quality: dict | None = None, counts: dict[str, int] | None = None, versions: dict[str, str] | None = None) -> str:
    columns = pipeline["dataset"]["columns"]
    target = next((c["name"] for c in columns if c["role"] == "target"), None)
    features = [c["name"] for c in columns if c["role"] == "feature"]
    task = pipeline["task"]["type"]
    algorithm = (run.get("algorithm") or next((n["params"].get("algorithm", {}).get("value") for n in pipeline["nodes"] if n["type"] == "model"), "")).replace("_", " ")
    dataset = run.get("dataset") or {}
    name = run.get("name") or pipeline["project"].get("name") or "Model"
    lines = [f"# Model card: {name}", "", f"A {task} model that predicts **{target}** using {algorithm}.", ""]
    if run.get("createdAt"):
        lines += [f"Trained {run['createdAt'][:10]} with Tabular Studio. Seed {pipeline['project']['seed']}.", ""]

    lines += ["## Data", ""]
    lines.append(f"- File: {dataset.get('name', 'unknown')}" + (f" ({dataset['rows']} rows)" if dataset.get("rows") else ""))
    if dataset.get("fingerprint"):
        lines.append(f"- File fingerprint: `{dataset['fingerprint'][:16]}` (a change in the file changes this)")
    if counts:
        lines.append("- Rows used: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    lines.append(f"- Predicts: {target}")
    lines.append(f"- Uses {len(features)} columns: {', '.join(features)}")
    left_out = [c["name"] for c in columns if c["role"] in ("exclude", "reference")]
    if left_out:
        lines.append(f"- Left out: {', '.join(left_out)}")
    if quality:
        lines += ["", "Quality of the file as read:", "", f"- Empty cells: {quality['missingCells']} ({quality['missingShare']:.1%} of all cells)",
                  f"- Repeated rows: {quality['duplicateRows']}"]
        if quality["constantColumns"]:
            lines.append(f"- Columns with a single value: {', '.join(quality['constantColumns'])}")
        for item in quality["columnsWithMissing"][:5]:
            lines.append(f"- '{item['column']}' is empty in {item['share']:.0%} of the rows")
        if quality["classShares"]:
            lines.append("- Share of each value of the target: " + ", ".join(f"{k} {v:.0%}" for k, v in quality["classShares"].items()))

    lines += ["", "## How the data was prepared", ""]
    lines += [f"{i}. {step}" for i, step in enumerate(describe_steps(pipeline), start=1)]
    lines += ["", "Everything that learns from data (fill values, categories, scaling) learned from the training rows only.", ""]

    lines += ["## How well it did", ""]
    metrics = run.get("metrics") or {}
    lines += _scores("On validation rows (used to compare models)", metrics.get("validation"))
    spread = metrics.get("spread")
    if spread:
        lines += ["Across folds (mean and spread):", ""] + [f"- {_label(k)}: {_number(v.get('mean'))} ± {_number(v.get('std'))}" for k, v in spread.items()] + [""]
    cutoff = run.get("cutoff")
    if cutoff:
        lines += card_lines(cutoff) + _scores("On validation rows, at the chosen cut-off", cutoff["scores"])
    if metrics.get("test"):
        lines += _scores("On test rows (the one-time final check)", metrics["test"])
        if run.get("testInterval"):
            low, high = run["testInterval"]
            lines += [f"A range for the test {_label(str(run.get('primaryMetric')))}, from resampling the test rows: {_number(low)} to {_number(high)}.", ""]
    else:
        lines += ["The final test has not been run.", ""]

    lines += ["## Limits", ""] + [f"- {x}" for x in limits(pipeline, run, quality, counts)] + [""]
    if versions:
        lines += ["## Reproduce", "", "Libraries: " + ", ".join(f"{k} {v}" for k, v in versions.items()), ""]
    return "\n".join(lines).rstrip() + "\n"
