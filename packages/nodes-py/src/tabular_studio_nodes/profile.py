"""Describes a table: what each column is, how complete it is, and what its values look like.

This is the profile the screens and the suggestion rules read (see docs/design/rule-engine.md).
Everything returned is plain JSON data: no NaN, no numpy types.
"""

from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
import pandas as pd

DATE_PATTERNS = (
    re.compile(r"^\d{4}-\d{1,2}-\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?)?"),
    re.compile(r"^\d{1,2}/\d{1,2}/\d{2,4}"),
    re.compile(r"^\d{1,2}\.\d{1,2}\.\d{2,4}"),
)
HISTOGRAM_BINS = 12


def _clean(value: Any) -> Any:
    """Turn numpy and pandas values into plain JSON values."""
    if value is None or value is pd.NaT:
        return None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        number = float(value)
        return None if math.isnan(number) or math.isinf(number) else number
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    return value


def _looks_like_dates(values: pd.Series) -> bool:
    sample = values.dropna().astype(str).head(200)
    if sample.empty:
        return False
    hits = sum(any(p.match(v) for p in DATE_PATTERNS) for v in sample)
    return hits / len(sample) >= 0.95


def _number_share(values: pd.Series) -> float:
    sample = values.dropna().astype(str).head(500)
    if sample.empty:
        return 0.0
    return float(pd.to_numeric(sample.str.replace(",", "", regex=False), errors="coerce").notna().mean())


def infer_dtype(series: pd.Series) -> str:
    """One of int, float, bool, category, string, datetime."""
    if pd.api.types.is_bool_dtype(series):
        return "bool"
    if pd.api.types.is_datetime64_any_dtype(series):
        return "datetime"
    if pd.api.types.is_integer_dtype(series):
        return "int"
    if pd.api.types.is_float_dtype(series):
        return "float"
    if _looks_like_dates(series):
        return "datetime"
    unique = series.nunique(dropna=True)
    count = max(1, series.notna().sum())
    return "category" if unique <= 50 or unique / count < 0.5 else "string"


def _numeric_stats(series: pd.Series) -> dict[str, Any]:
    values = series.dropna().astype(float)
    if values.empty:
        return {}
    q1, median, q3 = values.quantile([0.25, 0.5, 0.75]).tolist()
    spread = q3 - q1
    outliers = int(((values < q1 - 1.5 * spread) | (values > q3 + 1.5 * spread)).sum())
    counts, edges = np.histogram(values, bins=HISTOGRAM_BINS)
    return {
        "min": _clean(values.min()),
        "max": _clean(values.max()),
        "mean": _clean(values.mean()),
        "median": _clean(median),
        "std": _clean(values.std()),
        "skew": _clean(values.skew()),
        "q1": _clean(q1),
        "q3": _clean(q3),
        "outliers": outliers,
        "histogram": {"counts": [int(c) for c in counts], "min": _clean(edges[0]), "max": _clean(edges[-1])},
    }


# Words and signs that usually stand for "no value" in a text column. The ones the loader already
# treats as empty ("", NA, N/A, NaN, null) are left out, so only what it would miss is reported.
MARKER_CANDIDATES = (
    "?", "-", "--", "---", ".", "..", "n/a", "na", "Na", "nan", "NAN", "Null", "NULL", "none", "None",
    "NONE", "nil", "unknown", "Unknown", "UNKNOWN", "missing", "Missing", "MISSING", "undefined",
    "#N/A", " ", "  ",
)


def _markers(series: pd.Series) -> list[dict[str, Any]]:
    """Cells in a text column that look like a stand-in for a missing value, with how many there are."""
    found = []
    for candidate in MARKER_CANDIDATES:
        count = int((series == candidate).sum())
        if count:
            found.append({"value": candidate, "count": count})
    return found[:5]


def profile_column(series: pd.Series, name: str, rows: int) -> dict[str, Any]:
    dtype = infer_dtype(series)
    missing = int(series.isna().sum())
    unique = int(series.nunique(dropna=True))
    present = rows - missing
    info: dict[str, Any] = {
        "name": name,
        "dtype": dtype,
        "missing": missing,
        "missingPct": _clean(missing / rows) if rows else 0.0,
        "unique": unique,
        "uniquePct": _clean(unique / present) if present else 0.0,
        "constant": unique <= 1,
        "idLike": bool(unique > 0 and present > 0 and unique / present > 0.98 and dtype in ("int", "string", "category")),
    }
    if dtype in ("int", "float"):
        info.update(_numeric_stats(series))
    else:
        top = series.value_counts(dropna=True).head(5)
        info["top"] = [{"value": str(k), "count": int(v)} for k, v in top.items()]
        if dtype in ("string", "category"):
            info["numberLike"] = _number_share(series) >= 0.95
            markers = _markers(series)
            if markers:
                info["markers"] = markers
    if dtype == "datetime":
        parsed = pd.to_datetime(series, errors="coerce", format="mixed")
        info["min"], info["max"] = _clean(parsed.min()), _clean(parsed.max())
    return info


def profile_target(series: pd.Series) -> dict[str, Any]:
    out: dict[str, Any] = {"name": series.name, "missing": int(series.isna().sum()), "unique": int(series.nunique(dropna=True))}
    counts = series.value_counts(dropna=True)
    out["classes"] = [{"value": str(k), "count": int(v)} for k, v in counts.head(20).items()]
    if len(counts) > 0:
        out["minorityShare"] = _clean(counts.min() / counts.sum())
    if pd.api.types.is_numeric_dtype(series):
        out["skew"] = _clean(series.dropna().astype(float).skew())
    return out


def _target_as_numbers(series: pd.Series) -> pd.Series | None:
    """The target as numbers for correlations: numeric as is, two classes as 0 and 1, else None."""
    if pd.api.types.is_bool_dtype(series):
        return series.astype(float)
    if pd.api.types.is_numeric_dtype(series):
        return series.astype(float)
    values = series.dropna().unique()
    if len(values) == 2:
        order = sorted(values, key=str)
        return series.map({order[0]: 0.0, order[1]: 1.0})
    return None


def _correlation(a: pd.Series, b: pd.Series) -> float | None:
    """Pearson correlation of two number series over the rows where both exist, or None."""
    both = pd.concat([a, b], axis=1).dropna()
    if len(both) < 10 or both.iloc[:, 0].nunique() < 2 or both.iloc[:, 1].nunique() < 2:
        return None
    return _clean(both.iloc[:, 0].corr(both.iloc[:, 1]))


# A target with this many different values or fewer is treated as a set of classes.
_MAX_CLASSES = 20
# With fewer rows than this in a class, one column can seem to decide it by chance.
_MIN_CLASS_ROWS = 20
_SEPARATION_ROWS = 5_000
_MAX_CATEGORIES = 50
# How many ranges a number column may be cut into: enough for a cut-off or a band in the middle.
_MAX_RANGES = 4


def _best_ranges(gain: np.ndarray) -> float:
    """The best total from cutting the rows of `gain` into at most _MAX_RANGES runs, one class each.

    `gain` has one row per value of a column, in order, and one column per class. Scikit-learn is
    not used, because the browser engine loads it only when a model step needs it.
    """
    dp = np.full((_MAX_RANGES, gain.shape[1]), -np.inf)
    dp[0] = 0.0
    for row in gain:
        dp[1:] = np.maximum(dp[1:], dp[:-1].max(axis=1, keepdims=True))
        dp += row
    return float(dp.max())


def _separation(values: pd.Series, classes: pd.Series) -> float | None:
    """How well one column alone tells the classes apart: balanced accuracy from 0 to 1, or None.

    A number column is cut into at most four ranges, and any other column goes by its values. An
    empty cell counts as a value of its own, so a column that is only filled in for one class is
    found too. The score is measured on the rows it was fitted to: it asks whether the column
    settles the answer, not whether that would hold for new rows.
    """
    number = pd.api.types.is_numeric_dtype(values) and not pd.api.types.is_bool_dtype(values)
    keys = values.astype(float) if number else values.astype(str).where(values.notna())
    distinct = keys.nunique(dropna=False)
    if distinct < 2:
        return None
    # Text with almost as many values as rows would "decide" anything by memorising it.
    if not number and (distinct > _MAX_CATEGORIES or distinct * 10 > len(keys)):
        return None
    counts = pd.crosstab(keys, classes)  # sorted by value; rows with an empty cell are left out
    totals = classes.value_counts()
    gain = counts.to_numpy() / totals[counts.columns].to_numpy() / len(totals)
    empty = classes[keys.isna()]
    of_empty = (empty.value_counts() / totals).max() / len(totals) if len(empty) else 0.0
    filled = _best_ranges(gain) if number else float(gain.max(axis=1).sum())
    return _clean(round(filled + of_empty, 9))  # adding the shares leaves tiny float errors


def _add_target_separation(columns: list[dict[str, Any]], frame: pd.DataFrame, target: str) -> None:
    """Add `targetSeparation` to columns when the target is a set of classes (see rule C12)."""
    known = frame[frame[target].notna()]
    if len(known) > _SEPARATION_ROWS:
        known = known.sample(_SEPARATION_ROWS, random_state=0)
    counts = known[target].value_counts()
    if not 2 <= len(counts) <= _MAX_CLASSES or counts.min() < _MIN_CLASS_ROWS:
        return
    classes = known[target].astype(str)
    for info in columns:
        if info["name"] == target or info["dtype"] == "datetime":
            continue
        info["targetSeparation"] = _separation(known[info["name"]], classes)


def _add_target_relations(columns: list[dict[str, Any]], frame: pd.DataFrame, target: str) -> None:
    """Add `targetCorr` to number columns and `targetTrend` to date columns (see rules C12, S02)."""
    numbers = _target_as_numbers(frame[target])
    if numbers is None:
        return
    for info in columns:
        name = info["name"]
        if name == target:
            continue
        if info["dtype"] in ("int", "float"):
            info["targetCorr"] = _correlation(frame[name].astype(float), numbers)
        elif info["dtype"] == "datetime":
            parsed = pd.to_datetime(frame[name], errors="coerce", format="mixed")
            ticks = pd.Series(parsed.astype("int64").where(parsed.notna()), index=frame.index).astype(float)
            info["targetTrend"] = _correlation(ticks, numbers)


def profile(frame: pd.DataFrame, target: str | None = None) -> dict[str, Any]:
    """The profile of a table. `target`, if given and present, adds a description of that column."""
    rows = len(frame)
    result: dict[str, Any] = {
        "rows": rows,
        "columnCount": frame.shape[1],
        "duplicates": int(frame.duplicated().sum()) if rows else 0,
        "memoryMB": _clean(frame.memory_usage(deep=True).sum() / 1e6),
        "columns": [profile_column(frame[c], str(c), rows) for c in frame.columns],
    }
    if target is not None and target in frame.columns:
        result["target"] = profile_target(frame[target])
        _add_target_relations(result["columns"], frame, target)
        _add_target_separation(result["columns"], frame, target)
    return result
