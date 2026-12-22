"""Data for the charts on the Explore screen that the column profile cannot give: how two columns
move together, how every pair of number columns relates, and how a column spreads within each
class. They are drawn from the training rows only, and from a sample, so a large file stays quick."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

MAX_POINTS = 800
MAX_MATRIX = 14
MAX_GROUPS = 8


def _numeric(frame: pd.DataFrame, name: str) -> pd.Series:
    if name not in frame.columns:
        raise ValueError(f"E_INVALID_PARAM: there is no column {name!r}")
    series = pd.to_numeric(frame[name], errors="coerce")
    if series.notna().sum() < 2:
        raise ValueError(f"E_INVALID_PARAM: {name!r} has no numbers to draw")
    return series


def _number(value: Any) -> float | None:
    return None if value is None or not np.isfinite(value) else round(float(value), 6)


def scatter(frame: pd.DataFrame, config: dict[str, Any], seed: int) -> dict[str, Any]:
    """Points of one column against another, coloured by a column with few values when asked."""
    x, y = _numeric(frame, config["x"]), _numeric(frame, config["y"])
    colour = config.get("color")
    groups: list[str] = []
    codes = np.zeros(len(frame), dtype=int)
    if colour and colour in frame.columns:
        counts = frame[colour].astype(str).value_counts()
        groups = [str(v) for v in counts.index[:MAX_GROUPS]]
        lookup = {v: i for i, v in enumerate(groups)}
        codes = np.array([lookup.get(str(v), len(groups) - 1) for v in frame[colour]])
    both = pd.DataFrame({"x": x, "y": y, "g": codes}).dropna(subset=["x", "y"])
    used = len(both)
    if used > MAX_POINTS:
        both = both.sample(MAX_POINTS, random_state=seed).sort_index()
    corr = both["x"].corr(both["y"]) if len(both) > 2 else None
    return {
        "kind": "scatter",
        "x": config["x"],
        "y": config["y"],
        "groups": groups,
        "points": [[round(float(a), 6), round(float(b), 6), int(g)] for a, b, g in both.itertuples(index=False)],
        "rows": int(len(frame)),
        "used": int(used),
        "shown": int(len(both)),
        "correlation": _number(corr) if corr is not None else None,
    }


def correlation(frame: pd.DataFrame, config: dict[str, Any], seed: int) -> dict[str, Any]:
    """How strongly every pair of the chosen number columns moves together (-1 to 1)."""
    names = [c for c in config.get("columns", []) if c in frame.columns][:MAX_MATRIX]
    numbers = pd.DataFrame({c: pd.to_numeric(frame[c], errors="coerce") for c in names})
    numbers = numbers.loc[:, numbers.notna().sum() >= 2]
    if numbers.shape[1] < 2:
        raise ValueError("E_INVALID_PARAM: at least two number columns are needed")
    if len(numbers) > 5000:
        numbers = numbers.sample(5000, random_state=seed)
    matrix = numbers.corr()
    return {
        "kind": "correlation",
        "columns": [str(c) for c in matrix.columns],
        "matrix": [[_number(v) for v in row] for row in matrix.to_numpy()],
    }


def by_class(frame: pd.DataFrame, config: dict[str, Any], seed: int) -> dict[str, Any]:
    """The spread of one number column within each value of another (usually the class to predict)."""
    values = _numeric(frame, config["column"])
    group = config["group"]
    if group not in frame.columns:
        raise ValueError(f"E_INVALID_PARAM: there is no column {group!r}")
    labels = frame[group].astype(str)
    out = []
    for name in labels.value_counts().index[:MAX_GROUPS]:
        part = values[labels == name].dropna()
        if len(part) == 0:
            continue
        q1, median, q3 = part.quantile([0.25, 0.5, 0.75])
        out.append(
            {"group": str(name), "count": int(len(part)), "min": _number(part.min()), "q1": _number(q1), "median": _number(median),
             "q3": _number(q3), "max": _number(part.max()), "mean": _number(part.mean())}
        )
    return {"kind": "by_class", "column": config["column"], "group": group, "groups": out}


KINDS = {"scatter": scatter, "correlation": correlation, "by_class": by_class}


def chart(frame: pd.DataFrame, config: dict[str, Any], seed: int = 0) -> dict[str, Any]:
    kind = config.get("kind")
    if kind not in KINDS:
        raise ValueError(f"E_INVALID_PARAM: unknown chart {kind!r}")
    return KINDS[kind](frame, config, seed)
