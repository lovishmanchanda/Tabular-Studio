"""Dates written as text: which number is the day, and that every part of the app reads them alike."""

import json

import numpy as np
import pandas as pd
import pytest
from helpers import make_pipeline
from tabular_studio_nodes import run_pipeline, session
from tabular_studio_nodes.dates import day_comes_first, read_dates, time_order
from tabular_studio_nodes.profile import profile
from test_finish import predicted, train

COLUMNS = [{"name": "day", "dtype": "datetime", "role": "feature"}, {"name": "size", "dtype": "float", "role": "feature"}, {"name": "price", "dtype": "float", "role": "target"}]
MONTH = ("derive_feature", {"kind": "date_part", "newName": "month", "sourceColumns": ["day"], "datePart": "month"})
PREP = [MONTH, ("drop_columns", {"columns": ["day"]})]


def sales(style="%d/%m/%Y"):
    """120 days in a row, whose price depends on the month."""
    days = pd.date_range("2026-01-01", periods=120)
    size = np.random.default_rng(0).normal(size=len(days))
    return pd.DataFrame({"day": days.strftime(style), "size": size, "price": days.month * 10 + size})


@pytest.mark.parametrize("values, expected", [
    (["03/02/2026", "13/02/2026"], True),
    (["03/02/2026", "02/13/2026"], False),
    (["03/02/2026", "04/02/2026"], False),  # nothing tells
    (["13/02/2026", "02/13/2026"], False),  # both ways in one column
    (["03.02.2026"], True),
    (["2026-02-13", None], False),
    ([None, None], False),
    ([20260213, 20260214], False),
    (["\u00a003/02/2026", " 13/02/2026"], True),
])
def test_the_column_tells_whether_the_day_comes_first(values, expected):
    assert day_comes_first(pd.Series(values)) is expected


@pytest.mark.parametrize("text, day_first, expected", [
    ("03/02/2026", True, "2026-02-03"),
    ("03/02/2026", False, "2026-03-02"),
    ("13/02/2026", False, "2026-02-13"),
    ("2026-02-03", True, "2026-02-03"),
    ("2026-02-03 10:20", True, "2026-02-03 10:20"),
    ("3 Feb 2026", True, "2026-02-03"),
    ("03-02-2026", True, "2026-02-03"),
    ("2026-02-03T10:20:00+02:00", False, "2026-02-03 10:20"),
    ("2026-02-03T10:20:00.5Z", False, "2026-02-03 10:20:00.5"),
    ("2026-02-03 10:20:00 UTC", False, "2026-02-03 10:20"),
    ("03/02/2026 10:20 PM", True, "2026-02-03 22:20"),
    ("\u00a003/02/2026 ", True, "2026-02-03"),
    (20260203, True, "2026-02-03"),
    (20260203.0, False, "2026-02-03"),
])
def test_a_date_is_read_as_it_stands_in_the_file(text, day_first, expected):
    assert read_dates(pd.Series([text]), day_first).iloc[0] == pd.Timestamp(expected)


def test_what_is_not_a_date_is_empty_and_time_zones_can_differ():
    dates = read_dates(pd.Series(["2026-01-01T09:00:00+01", "2026-07-01T09:00:00+02:00", "soon", None]))
    assert dates.dt.hour.tolist()[:2] == [9, 9] and dates.isna().tolist() == [False, False, True, True]


def test_the_order_in_time_is_not_the_order_of_the_letters():
    assert np.argsort(time_order(pd.Series(["10/1/2026", "2/1/2026", "25/12/2025"])).to_numpy()).tolist() == [2, 1, 0]
    assert np.argsort(time_order(pd.Series(["Q2", None, "Q1"])).to_numpy()).tolist() == [2, 0, 1]
    assert time_order(pd.Series([3, 1])).tolist() == [3, 1]


def test_cells_that_are_not_dates_come_last_and_leave_the_rest_in_order():
    frame = sales()
    frame.loc[5, "day"], frame.loc[40, "day"] = "unknown", None
    split = ("split", {"strategy": "time", "timeColumn": "day"})
    parts = run_pipeline(make_pipeline([split], columns=COLUMNS), frame).outputs["n1"].parts
    rest = frame["day"].drop([5, 40]).tolist()
    order = pd.concat(parts.values())["day"].tolist()
    assert order[:-2] == rest and order[-2] == "unknown"


def test_the_file_decides_even_when_a_filter_leaves_no_row_that_tells():
    frame = sales().assign(early=lambda f: f["day"].str[:2].astype(int) <= 12)
    keep = ("filter_rows", {"column": "early", "operator": "==", "value": True})
    split = ("split", {"strategy": "time", "timeColumn": "day"})
    parts = run_pipeline(make_pipeline([keep, split, MONTH], columns=COLUMNS), frame).outputs["n3"].parts
    found = pd.concat(parts.values())
    assert found["month"].tolist() == (found["price"] - found["size"]).div(10).round().tolist()
    assert found["month"].is_monotonic_increasing and set(found["month"]) == {1, 2, 3, 4}


@pytest.mark.parametrize("style", ["%d/%m/%Y", "%d.%m.%Y", "%m/%d/%Y", "%Y-%m-%d"])
def test_every_way_to_write_a_date_gives_the_same_profile_split_and_model(style):
    frame = sales(style)
    day = profile(frame, "price")["columns"][0]
    assert (day["dtype"], day["min"], day["max"]) == ("datetime", "2026-01-01T00:00:00", "2026-04-30T00:00:00")
    assert day["targetTrend"] > 0.9
    split = ("split", {"strategy": "time", "timeColumn": "day"})
    parts = run_pipeline(make_pipeline([split], columns=COLUMNS), frame).outputs["n1"].parts
    assert pd.concat(parts.values())["day"].tolist() == frame["day"].tolist()
    _, outcome = train(frame, "linear_regression", split=("split", {}), prep=PREP, columns=COLUMNS)
    assert outcome["validation"]["r2"] == pytest.approx(1, abs=1e-6)


def test_new_rows_are_read_the_way_the_file_writes_its_dates():
    """3 April, in a file with the day first. On its own the row could also be 4 March."""
    train(sales(), "linear_regression", split=("split", {}), prep=PREP, columns=COLUMNS)
    row = {"day": "03/04/2026", "size": "0"}
    assert predicted(pd.DataFrame([row]))["prediction"].iloc[0] == pytest.approx(40)
    assert json.loads(session.predict_row("r1", json.dumps(row)))["prediction"] == pytest.approx(40)
    assert json.loads(session.predict_row("r1", json.dumps({**row, "day": "2026-04-03"})))["prediction"] == pytest.approx(40)
    why = json.loads(session.explain_answer("r1", json.dumps({"values": row})))
    assert why["answer"] == pytest.approx(40)
    assert why["usual"] == pytest.approx(25, abs=3)  # the ordinary rows are read with the day first too
    assert next(c["value"] for c in why["columns"] if c["column"] == "day") == "03/04/2026"
