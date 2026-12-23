import json

import pytest

from helpers import HOUSING_COLUMNS, make_pipeline
from tabular_studio_nodes import session
from tabular_studio_nodes.charts import chart

CLASSIFY = [dict(c, role="exclude" if c["name"] == "price" else "target" if c["name"] == "expensive" else c["role"]) for c in HOUSING_COLUMNS]
SPLIT = ("split", {"strategy": "stratified"})


def draw(housing, config, classification=True):
    pipeline = make_pipeline([SPLIT], task="classification" if classification else "regression", columns=CLASSIFY if classification else None)
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    try:
        return json.loads(session.chart_data(json.dumps(pipeline), "{}", "n1", json.dumps(config)))
    finally:
        session.reset()


def test_a_scatter_has_points_groups_and_a_correlation(housing):
    out = draw(housing, {"kind": "scatter", "x": "area", "y": "price", "color": "expensive"})
    assert out["kind"] == "scatter" and out["shown"] == len(out["points"]) > 100
    assert out["groups"] and all(len(p) == 3 for p in out["points"])
    assert out["correlation"] is not None and out["correlation"] > 0.5


def test_a_scatter_is_a_sample_when_there_are_many_rows(housing):
    import pandas as pd

    big = pd.concat([housing] * 4, ignore_index=True)
    out = chart(big, {"kind": "scatter", "x": "area", "y": "price"}, seed=1)
    assert out["shown"] == 800 and out["used"] > 800


def test_the_correlation_matrix_is_square_and_has_ones_on_the_diagonal(housing):
    out = draw(housing, {"kind": "correlation", "columns": ["area", "rooms", "age", "income", "price"]})
    n = len(out["columns"])
    assert n == 5 and all(len(row) == n for row in out["matrix"])
    assert all(out["matrix"][i][i] == pytest.approx(1.0) for i in range(n))


def test_a_column_is_summarised_within_each_class(housing):
    out = draw(housing, {"kind": "by_class", "column": "area", "group": "expensive"})
    assert {g["group"] for g in out["groups"]} == {"0", "1"}
    for g in out["groups"]:
        assert g["min"] <= g["q1"] <= g["median"] <= g["q3"] <= g["max"]


def test_a_chart_of_text_or_an_unknown_column_is_refused_with_a_reason(housing):
    with pytest.raises(ValueError, match="no numbers"):
        chart(housing, {"kind": "scatter", "x": "city", "y": "price"})
    with pytest.raises(ValueError, match="no column"):
        chart(housing, {"kind": "scatter", "x": "nope", "y": "price"})
    with pytest.raises(ValueError, match="unknown chart"):
        chart(housing, {"kind": "pie"})
    with pytest.raises(ValueError, match="two number columns"):
        chart(housing, {"kind": "correlation", "columns": ["area", "city"]})
