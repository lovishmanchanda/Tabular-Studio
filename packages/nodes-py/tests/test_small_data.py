"""Files that are awkward but ordinary: a yes/no target with empty cells, very few rows, rare classes.
A score that cannot be worked out is None, and what cannot be done is said in plain words."""

import json

import numpy as np
import pandas as pd
import pytest
from helpers import make_pipeline
from tabular_studio_nodes import session
from test_finish import train

NUMBER = [{"name": n, "dtype": "float", "role": r} for n, r in (("x", "feature"), ("z", "feature"), ("y", "target"))]
SPLIT = ("split", {})


def table(answers):
    rng = np.random.default_rng(1)
    return pd.DataFrame({"x": rng.normal(size=len(answers)), "z": rng.normal(size=len(answers)), "y": answers})


def run(frame, steps, task="classification"):
    session.open_file(frame.to_csv(index=False).encode())
    pipeline = make_pipeline(steps, task, NUMBER)
    pipeline["task"]["primaryMetric"] = "f1"
    return json.loads(session.run_train(json.dumps(pipeline), "{}", "r1", "off", lambda _: None))


def everything_after_training():
    """What the screens ask for once a model is trained. Each answer has to be plain JSON."""
    return json.loads(session.explain_run("r1")), json.loads(session.test_run("r1"))


@pytest.mark.parametrize("algorithm", ["random_forest", "svm", "mlp"])
@pytest.mark.parametrize("method", ["holdout", "stratified_kfold"])
def test_a_yes_no_target_with_empty_cells_trains_like_one_without(algorithm, method):
    frame = table([(True, False, None)[i % 3] for i in range(150)])
    keep = ("filter_rows", {"column": "y", "operator": "not_null"})
    out = run(frame, [keep, SPLIT, ("model", {"algorithm": algorithm}), ("validate", {"method": method})])
    assert out["status"] == "succeeded", out
    found, _ = everything_after_training()
    assert found["confusion"]["classes"] == ["False", "True"]
    assert json.loads(session.predict_row("r1", '{"x": "0", "z": "0"}'))["prediction"] in ("False", "True")
    full = frame.dropna().reset_index(drop=True).astype({"y": bool})
    _, same = train(full, algorithm, "classification", split=SPLIT, prep=[], columns=NUMBER, method=method)
    assert out["validation"] == same["validation"]


@pytest.mark.parametrize("algorithm", ["random_forest", "linear_regression", "mlp", "gradient_boosting"])
def test_a_single_validation_row_has_no_r2(algorithm):
    _, out = train(table(np.arange(5.0)), algorithm, split=("split", {"ratios": [0.6, 0.2, 0.2]}), prep=[], columns=NUMBER)
    assert out["validation"]["r2"] is None and out["validation"]["rmse"] >= 0
    found, test = everything_after_training()
    assert {i["importance"] for i in found["importance"]} == {0.0}
    assert test["test"]["r2"] is None and test["interval"] is None


@pytest.mark.parametrize("algorithm", ["random_forest", "logistic_regression", "mlp", "gradient_boosting", "svm"])
@pytest.mark.parametrize("classes, rows", [(5, 10), (3, 12), (40, 90)])
def test_validation_rows_may_miss_classes_or_hold_unknown_ones(algorithm, classes, rows):
    train(table([f"c{i % classes}" for i in range(rows)]), algorithm, "classification", split=("split", {"ratios": [0.6, 0.2, 0.2]}), prep=[], columns=NUMBER)
    found, _ = everything_after_training()
    assert np.array(found["confusion"]["matrix"]).sum() <= found["rows"]


def failure(answers, model, method="holdout", task="classification"):
    """What the user is told when training in the order of the file does not work out."""
    out = run(table(answers), [("split", {"shuffle": False}), ("model", {"algorithm": model}), ("validate", {"method": method})], task)
    assert out["status"] == "failed", out
    return out["error"]["message"]


def test_what_cannot_be_trained_is_said_in_plain_words():
    assert "all have the same answer" in failure(["no"] * 29 + ["yes"], "random_forest")
    assert "In one round of checking" in failure(["yes"] + ["no"] * 29, "logistic_regression", "kfold")
    for answers, task in (([True, False, None] * 20, "classification"), (["a", None, "b"] * 20, "classification"), ([1.0, None, 3.0] * 20, "regression")):
        assert "20 of the rows have no value for 'y'" in failure(answers, "random_forest", task=task)
    assert "too few training rows" in failure(range(6), "ridge", "kfold", "regression")
