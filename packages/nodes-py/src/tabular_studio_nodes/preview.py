"""A look at the table as it leaves any step, so a person can watch the data change as steps are
added, and compare it with the step before. The test rows are never shown: seeing them while
choosing steps would defeat the point of keeping them back for the final test."""

from __future__ import annotations

import json
from typing import Any

import pandas as pd

from .profile import infer_dtype

SHOWN_PARTS = ("all", "train", "validation")
COMPARE_ROWS = 300


def _same(a: pd.Series, b: pd.Series) -> bool:
    try:
        return bool(a.reset_index(drop=True).equals(b.reset_index(drop=True)))
    except Exception:  # noqa: BLE001 - columns of unusual types are shown as changed rather than failing the view
        return False


def describe(node: dict, current: dict[str, pd.DataFrame], before: dict[str, pd.DataFrame] | None, part: str, rows: int, columns: int) -> dict[str, Any]:
    if part not in SHOWN_PARTS:
        raise ValueError("The test rows stay hidden until the final test, so they cannot be shown here")
    if part not in current:
        part = "train" if "train" in current else "all"
    frame = current[part]
    previous = None if before is None else before.get(part)
    status: dict[str, str] = {}
    removed: list[str] = []
    if previous is not None:
        removed = [c for c in previous.columns if c not in frame.columns]
        rows_match = len(previous) == len(frame)
        head, old = frame.head(COMPARE_ROWS), previous.head(COMPARE_ROWS)
        for name in frame.columns:
            if name not in previous.columns:
                status[name] = "new"
            elif infer_dtype(frame[name]) != infer_dtype(previous[name]):
                status[name] = "changed"
            elif rows_match and not _same(head[name], old[name]):
                status[name] = "changed"
            else:
                status[name] = "same"
    shown = list(frame.columns[:columns])
    table = frame[shown].head(rows)
    return {
        "node": node["id"],
        "type": node["type"],
        "part": part,
        "partRows": {name: int(len(f)) for name, f in current.items() if name in SHOWN_PARTS},
        "previousRows": None if previous is None else int(len(previous)),
        "columns": [{"name": str(c), "dtype": infer_dtype(frame[c]), "status": status.get(c, "same" if previous is not None else "same")} for c in shown],
        "removedColumns": [str(c) for c in removed],
        "moreColumns": max(0, len(frame.columns) - len(shown)),
        "rows": json.loads(table.to_json(orient="values", date_format="iso", double_precision=6)),
    }
