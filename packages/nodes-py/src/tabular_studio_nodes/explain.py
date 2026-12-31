"""What a trained model does and where it fails, computed on rows it did not learn from.

Everything here reads the validation rows (or the training rows when the split kept no validation
rows, and says so). The test rows are not read here: they belong to the final test only.
"""

from __future__ import annotations

from typing import Any, Callable

import numpy as np
import pandas as pd

from .context import Ctx, Data, finite
from .custom import ROW_MARK
from .cutoff import positive_scores, rows_to_count
from .registry import resolve_params

MAX_ROWS = 1500  # rows used for the importance estimate: enough for a stable ranking, quick to run
REPEATS = 3
SCATTER_POINTS = 400
WORST_ROWS = 10
PREDICTION_METRICS = {"rmse", "mae", "r2", "mape", "accuracy", "f1", "precision", "recall"}


def _rows(data: Data) -> tuple[str, pd.DataFrame]:
    validation = data.parts.get("validation")
    if validation is not None and len(validation) > 0:
        return "validation", validation
    return "train", data.parts["train"]


def _primary(task: str) -> str:
    return "accuracy" if task == "classification" else "r2"


def score_predictions(task: str, name: str, y_true: Any, y_pred: Any, classes: Any = None) -> float | None:
    """One score of the PREDICTION_METRICS. None when these rows cannot give it, as with R² on a single row."""
    from sklearn import metrics as skm  # loaded on first use: the engine starts without scikit-learn

    if task == "classification":
        binary = classes is not None and len(classes) == 2
        extra = {"pos_label": classes[1]} if binary else {}
        average = "binary" if binary else "macro"
        if name == "accuracy":
            return finite(skm.accuracy_score(y_true, y_pred))
        fn = {"f1": skm.f1_score, "precision": skm.precision_score, "recall": skm.recall_score}[name]
        return finite(fn(y_true, y_pred, average=average, zero_division=0, **extra))
    return finite(
        {"rmse": lambda: np.sqrt(skm.mean_squared_error(y_true, y_pred)), "mae": lambda: skm.mean_absolute_error(y_true, y_pred),
         "r2": lambda: skm.r2_score(y_true, y_pred), "mape": lambda: skm.mean_absolute_percentage_error(y_true, y_pred)}[name]()
    )


def feature_groups(columns: list[str]) -> dict[str, list[str]]:
    """The columns the model sees, grouped by the column they came from (one-hot columns together)."""
    groups: dict[str, list[str]] = {}
    for name in columns:
        groups.setdefault(name.split("=", 1)[0], []).append(name)
    return groups


def importance(model: Any, frame: pd.DataFrame, ctx: Ctx, cancelled: Callable[[], bool]) -> list[dict[str, Any]]:
    """How much the score drops when one feature's values are shuffled (permutation importance)."""
    rng = np.random.default_rng(ctx.seed)
    sample = frame.sample(n=min(len(frame), MAX_ROWS), random_state=ctx.seed) if len(frame) > MAX_ROWS else frame
    sample = sample.reset_index(drop=True)
    name = _primary(model.task)
    classes = model.classes
    truth = sample[ctx.target]
    base = score_predictions(model.task, name, truth, model.predict(sample), classes)
    out = []
    # A single row has no score to drop, and shuffling leaves it as it is: nothing matters there.
    for group, columns in feature_groups(model.columns).items():
        if cancelled():
            break
        drops = []
        for _ in range(REPEATS if base is not None else 0):
            shuffled = sample.copy()
            order = rng.permutation(len(sample))
            shuffled[columns] = sample[columns].to_numpy()[order]
            drops.append(base - score_predictions(model.task, name, truth, model.predict(shuffled), classes))
        out.append({"feature": group, "importance": float(np.mean(drops or 0)), "spread": float(np.std(drops or 0))})
    out.sort(key=lambda r: r["importance"], reverse=True)
    return out


def _confusion(model: Any, truth: pd.Series, predicted: np.ndarray) -> dict[str, Any]:
    from sklearn import metrics as skm

    classes = [c.item() if hasattr(c, "item") else c for c in model.classes]
    # scikit-learn refuses rows that hold none of the classes the model learned, which a small part can do.
    known = truth.isin(model.classes).any()
    matrix = skm.confusion_matrix(truth, predicted, labels=model.classes) if known else np.zeros((len(classes), len(classes)), dtype=int)
    precision, recall, f1, support = skm.precision_recall_fscore_support(truth, predicted, labels=model.classes, zero_division=0)
    return {
        "classes": [str(c) for c in classes],
        "matrix": matrix.tolist(),
        "perClass": [
            {"class": str(c), "precision": float(precision[i]), "recall": float(recall[i]), "f1": float(f1[i]), "support": int(support[i])}
            for i, c in enumerate(classes)
        ],
    }


def class_recall(model: Any, frame: pd.DataFrame, ctx: Ctx) -> dict[str, dict[str, float]] | None:
    """Recall and share of each class on the given rows; None unless this is a classifier."""
    if model.task != "classification" or model.classes is None or len(frame) == 0:
        return None
    detail = _confusion(model, frame[ctx.target], model.predict(frame))["perClass"]
    return {d["class"]: {"recall": d["recall"], "support": d["support"], "share": d["support"] / len(frame)} for d in detail}


def _worst_classification(model: Any, frame: pd.DataFrame, truth: pd.Series, predicted: np.ndarray) -> list[tuple[int, float]]:
    wrong = np.flatnonzero(truth.to_numpy() != predicted)
    scores = model.scores(frame)
    if scores is not None and scores.ndim == 2:
        confidence = scores.max(axis=1)
        wrong = wrong[np.argsort(-confidence[wrong])]
        return [(int(i), float(confidence[i])) for i in wrong[:WORST_ROWS]]
    return [(int(i), 1.0) for i in wrong[:WORST_ROWS]]


ORIGINAL_COLUMNS = 6


def split_rows(pipeline: dict, source: pd.DataFrame) -> dict[str, np.ndarray]:
    """Which rows of the file, counted from 0, are in each part.

    The steps up to the split are run again on a copy of the file that has each row's number added.
    Row i of a part is the i-th row listed here, unless the user's own code moved, added or removed
    rows after the split.
    """
    from .runner import run_pipeline

    nodes = pipeline["nodes"]
    stop = next(i for i, n in enumerate(nodes) if n["type"] == "split")
    marked = source.assign(**{ROW_MARK: np.arange(len(source))})
    head, columns = [], list(source.columns)
    for node in nodes[: stop + 1]:
        if node["type"] == "drop_duplicates" and not resolve_params(node)["subset"]:
            # The row numbers make every row different, so repeats are looked for in the other columns.
            node = {**node, "params": {**node["params"], "subset": {"value": columns}}}
        elif node["type"] == "drop_columns":
            columns = [c for c in columns if c not in resolve_params(node)["columns"]]
        head.append(node)
    result = run_pipeline({**pipeline, "nodes": head}, marked, want={nodes[stop]["id"]}, viz="off")
    return {name: part[ROW_MARK].to_numpy() for name, part in result.outputs[nodes[stop]["id"]].parts.items()}


def explain(model: Any, data: Data, ctx: Ctx, cancelled: Callable[[], bool] = lambda: False, original: pd.DataFrame | None = None, first_row: int = 2) -> dict[str, Any]:
    """Importance, errors and the worst-predicted rows of a model, on rows it did not train on.

    `original` is the same rows as they are in the file, before any filling, encoding or scaling,
    indexed by their place in it. `first_row` is the line of the file the first of them is on.
    """
    partition, frame = _rows(data)
    frame = frame.reset_index(drop=True)
    if len(frame) == 0:
        raise ValueError("E_INVALID_PARAM: there are no rows to explain with")
    truth = frame[ctx.target]
    predicted = model.predict(frame)
    out: dict[str, Any] = {"partition": partition, "rows": len(frame), "task": model.task, "importance": importance(model, frame, ctx, cancelled)}
    top = [r["feature"] for r in out["importance"][:4]]
    shown = [c for g in top for c in feature_groups(model.columns).get(g, [])][:6]
    kept = None
    if original is not None:
        names = [c for c in original.columns if c != ctx.target]
        kept = [c for c in top if c in names] + [c for c in names if c not in top]
        kept = kept[:ORIGINAL_COLUMNS]

    def as_in_the_file(i: int) -> dict[str, Any]:
        if original is None or kept is None:
            return {}
        row = int(original.index[i])
        return {"row": row, "fileRow": row + first_row, "original": {k: _plain(original[k].iloc[i]) for k in kept}}

    if model.task == "classification":
        out["confusion"] = _confusion(model, truth, predicted)
        indices = _worst_classification(model, frame, truth, predicted)
        out["worst"] = [
            {"position": i, "actual": str(truth.iloc[i]), "predicted": str(predicted[i]), "confidence": c,
             "values": {k: _plain(frame[k].iloc[i]) for k in shown}, **as_in_the_file(i)}
            for i, c in indices
        ]
        out["errorRate"] = float(np.mean(truth.to_numpy() != predicted))
        scores = positive_scores(model, frame)
        curves = _curves(model, truth, scores)
        if curves is not None:
            out["curves"] = curves
        out["cutoff"] = rows_to_count(model, truth, scores) if partition == "validation" else None
    else:
        error = predicted - truth.to_numpy()
        order = np.argsort(-np.abs(error))[:WORST_ROWS]
        rng = np.random.default_rng(ctx.seed)
        pick = np.sort(rng.choice(len(frame), size=min(len(frame), SCATTER_POINTS), replace=False))
        out["residuals"] = {
            "actual": [float(v) for v in truth.to_numpy()[pick]],
            "predicted": [float(v) for v in np.asarray(predicted)[pick]],
            "meanError": float(np.mean(error)),
            "meanAbsoluteError": float(np.mean(np.abs(error))),
            "p90AbsoluteError": float(np.percentile(np.abs(error), 90)),
        }
        counts, edges = np.histogram(error, bins=24)
        out["errorHistogram"] = {"edges": [float(e) for e in edges], "counts": [int(c) for c in counts]}
        out["worst"] = [
            {"position": int(i), "actual": float(truth.iloc[i]), "predicted": float(predicted[i]), "error": float(error[i]),
             "values": {k: _plain(frame[k].iloc[i]) for k in shown}, **as_in_the_file(int(i))}
            for i in order
        ]
    return out


def _thin(values: np.ndarray, limit: int = 120) -> list[float]:
    """At most `limit` evenly spaced points of a curve, always keeping the first and the last."""
    if len(values) <= limit:
        return [round(float(v), 5) for v in values]
    keep = np.unique(np.linspace(0, len(values) - 1, limit).astype(int))
    return [round(float(values[i]), 5) for i in keep]


def _curves(model: Any, truth: pd.Series, scores: np.ndarray | None) -> dict[str, Any] | None:
    """The ROC and precision-recall curves of a two-class model, or None for any other model.

    The second class (in sorted order) is the one counted as positive. A curve needs a score for
    each row: a probability, or failing that a distance from the boundary."""
    from sklearn import metrics as skm

    if scores is None:
        return None
    classes = model.classes
    positive = (truth.to_numpy() == classes[1]).astype(int)
    if positive.min() == positive.max() or not np.isfinite(scores).all():
        return None
    fpr, tpr, _ = skm.roc_curve(positive, scores)
    precision, recall, _ = skm.precision_recall_curve(positive, scores)
    return {
        "positive": str(classes[1]),
        "share": float(positive.mean()),
        "roc": {"fpr": _thin(fpr), "tpr": _thin(tpr), "auc": float(skm.roc_auc_score(positive, scores))},
        "pr": {"recall": _thin(recall), "precision": _thin(precision), "average": float(skm.average_precision_score(positive, scores))},
    }


def _plain(value: Any) -> Any:
    if isinstance(value, (np.floating, float)):
        return finite(value, 4)
    if isinstance(value, np.integer):
        return int(value)
    return value if isinstance(value, (int, str, bool)) or value is None else str(value)


def interval(model: Any, frame: pd.DataFrame, ctx: Ctx, metric: str, resamples: int = 300) -> list[float] | None:
    """A 95% range for a score, from resampling the rows. It shows how much a small set can swing."""
    if metric not in PREDICTION_METRICS or len(frame) < 10:
        return None
    frame = frame.reset_index(drop=True)
    truth = frame[ctx.target].to_numpy()
    predicted = np.asarray(model.predict(frame))
    rng = np.random.default_rng(ctx.seed)
    scores = []
    for _ in range(resamples):
        pick = rng.integers(0, len(frame), len(frame))
        try:
            score = score_predictions(model.task, metric, truth[pick], predicted[pick], model.classes)
        except ValueError:
            continue
        if score is not None:
            scores.append(score)
    if len(scores) < resamples // 2:
        return None
    return [float(np.percentile(scores, 2.5)), float(np.percentile(scores, 97.5))]
