"""Each column's push on one answer: checked against answers that can be worked out exactly."""

import itertools
import json
import math

import numpy as np
import pandas as pd
import pytest
from helpers import make_pipeline
from tabular_studio_nodes import session
from tabular_studio_nodes.attribution import pushes
from test_finish import PREP, train
from test_run_train import ALL_MODELS, hashes_of


@pytest.fixture(autouse=True)
def clean():
    yield
    session.reset()


def explained(about, run_id="r1"):
    return json.loads(session.explain_answer(run_id, json.dumps(about)))


def a_row(run_id="r1"):
    """A row the page can ask about: one of the worst-predicted."""
    return json.loads(session.explain_run(run_id))["worst"][0]


def table(n=400, seed=0):
    rng = np.random.default_rng(seed)
    return pd.DataFrame({"a": rng.normal(size=n), "b": rng.normal(size=n), "c": rng.choice(["x", "y"], n)})


def test_a_straight_line_gives_each_column_its_weight_times_its_distance_from_average():
    ordinary = table()
    row = pd.DataFrame({"a": [2.0], "b": [-1.0], "c": ["y"]})
    answer = lambda f: (3 * f["a"] - 2 * f["b"]).to_numpy(dtype=float)  # noqa: E731 - "c" is not used at all
    out = pushes(answer, row, ordinary, ["a", "b", "c"], seed=1)
    exact = [3 * (2 - ordinary["a"].mean()), -2 * (-1 - ordinary["b"].mean()), 0]
    assert np.abs(out["push"] - exact).max() < 4 * out["unsure"].max()
    assert out["push"][2] == 0 and out["unsure"][2] == 0


def test_columns_that_work_together_share_the_push():
    """Compared with the definition: the average over every order and every ordinary row."""
    ordinary = table(40)
    row = pd.DataFrame({"a": [1.5], "b": [1.0], "c": ["y"]})
    answer = lambda f: ((f["a"] * f["b"]) * np.where(f["c"] == "y", 2, 1)).to_numpy(dtype=float)  # noqa: E731
    exact = dict.fromkeys("abc", 0.0)
    for order in itertools.permutations("abc"):
        mixed, before = ordinary.copy(), answer(ordinary).mean()
        for column in order:
            mixed[column] = row[column].iloc[0]
            now = answer(mixed).mean()
            exact[column] += (now - before) / math.factorial(3)
            before = now
    out = pushes(answer, row, ordinary, ["a", "b", "c"], seed=3)
    for i, column in enumerate("abc"):
        assert out["push"][i] == pytest.approx(exact[column], abs=4 * out["unsure"][i] + 1e-9)


@pytest.mark.parametrize("algorithm,task", ALL_MODELS)
def test_every_model_can_be_explained_and_the_pushes_add_up(housing, algorithm, task):
    extra = {"epochs": 8, "hidden_layers": [4]} if algorithm == "mlp" else {"n_estimators": 10} if algorithm in ("random_forest", "gradient_boosting") else {}
    train(housing, algorithm, task, extra)
    worst = a_row()
    out = explained({"row": worst["row"]})
    assert out["usual"] + sum(c["push"] for c in out["columns"]) == pytest.approx(out["answer"], abs=1e-3 * max(1, abs(out["answer"])))
    assert [c["column"] for c in out["columns"]] != [] and {c["column"] for c in out["columns"]} == {"area", "rooms", "age", "income", "city"}
    if task == "regression":
        assert out["kind"] == "value" and out["answer"] == pytest.approx(worst["predicted"], rel=1e-4)
    else:
        assert out["kind"] in ("chance", "score") and str(out["predicted"]) == worst["predicted"]
    if algorithm == "dummy":
        assert all(c["push"] == 0 for c in out["columns"])


def test_values_from_the_form_give_the_same_answer_as_the_row_they_came_from(housing):
    train(housing, extra={"n_estimators": 20})
    row = a_row()["row"]
    from_file = explained({"row": row})
    typed = explained({"values": {c["column"]: c["value"] for c in from_file["columns"]}})
    assert typed["answer"] == pytest.approx(from_file["answer"], rel=1e-3)
    assert explained({"row": row}) == from_file  # asking twice gives the same pushes


def test_a_typed_row_is_explained_at_the_cutoff_its_answer_was_given_at(housing):
    train(housing, "logistic_regression", "classification", split=("split", {"strategy": "stratified"}))
    values = {c["column"]: c["value"] for c in explained({"row": a_row()["row"]})["columns"]}
    seen = set()
    for cutoff in (None, 0.001, 0.999):
        given = json.loads(session.predict_row("r1", json.dumps(values), json.dumps(cutoff)))
        why = explained({"values": values, "cutoff": cutoff})
        assert why["predicted"] == given["prediction"]
        assert why["answer"] == pytest.approx(given["scores"][f"probability_{int(given['prediction'])}"], abs=1e-6)
        seen.add(why["predicted"])
    assert seen == {0, 1}


def test_only_rows_the_screen_shows_can_be_asked_about(housing):
    train(housing)
    # with no shuffling, the last rows of the file are the sealed test rows and the first ones trained the model
    for row in (len(housing) - 1, 0, 10_000):
        with pytest.raises(ValueError, match="only rows the scores"):
            explained({"row": row})


def test_a_model_that_looks_at_the_rows_above_is_refused_in_plain_words(housing):
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    lag = ("derive_feature", {"kind": "lag", "newName": "area_before", "sourceColumns": ["area"], "periods": 1})
    steps = [("split", {}), lag, ("impute", {"columns": ["age", "area_before"]}), *PREP[1:], ("model", {"algorithm": "ridge"})]
    pipeline = make_pipeline(steps)
    session.run_train(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), "r1", "off", lambda _: None)
    with pytest.raises(ValueError, match="rows around each row"):
        explained({"row": a_row()["row"]})


def test_rows_are_found_again_after_repeats_and_columns_were_removed(housing):
    repeated = pd.concat([housing.iloc[:50], housing], ignore_index=True)
    session.reset()
    session.open_file(repeated.to_csv(index=False).encode())
    pipeline = make_pipeline([("drop_columns", {"columns": ["id"]}), ("drop_duplicates", {}), ("filter_rows", {"column": "area", "operator": ">", "value": 60}),
                              ("split", {}), *PREP, ("model", {"algorithm": "ridge"})])
    session.run_train(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), "r1", "off", lambda _: None)
    worst = a_row()
    assert worst["actual"] == pytest.approx(repeated["price"].iloc[worst["row"]]) and "id" not in worst["original"]
    assert explained({"row": worst["row"]})["answer"] == pytest.approx(worst["predicted"], rel=1e-4)


def test_the_row_number_counts_the_lines_above_the_names(housing):
    session.reset()
    session.open_file(b"sold in 2026\n" + housing.to_csv(index=False).encode(), '{"skipRows": 1}')
    pipeline = make_pipeline([("split", {}), *PREP, ("model", {"algorithm": "ridge"})])
    pipeline["nodes"][0]["params"]["skipRows"] = {"value": 1, "source": "user"}
    session.run_train(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), "r1", "off", lambda _: None)
    worst = a_row()
    assert worst["fileRow"] == worst["row"] + 3
    assert worst["actual"] == pytest.approx(housing["price"].iloc[worst["row"]])


