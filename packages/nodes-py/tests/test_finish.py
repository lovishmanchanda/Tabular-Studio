"""Explaining, testing, predicting and exporting a trained model."""

import io
import json
import subprocess
import sys
import zipfile

import pandas as pd
import pytest
from helpers import HOUSING_COLUMNS, make_pipeline
from tabular_studio_nodes import session
from test_run_train import hashes_of

CLASSIFY = [dict(c, role="exclude" if c["name"] == "price" else "target" if c["name"] == "expensive" else c["role"]) for c in HOUSING_COLUMNS]
PREP = [("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("scale", {})]
# no shuffling: the test rows are the last rows of the file, so the same rows can be sent back as "new" data
ORDERED = ("split", {"shuffle": False})


def train(housing, algorithm="random_forest", task="regression", extra=None, run_id="r1", split=ORDERED, method="holdout"):
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    steps = [split, *PREP, ("model", {"algorithm": algorithm, **(extra or {})}), ("validate", {"method": method})]
    pipeline = make_pipeline(steps, task=task, columns=CLASSIFY if task == "classification" else None)
    if task == "classification":
        pipeline["task"]["primaryMetric"] = "f1"
    outcome = json.loads(session.run_train(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), run_id, "off", lambda _: None))
    assert outcome["status"] == "succeeded", outcome
    return pipeline, outcome


@pytest.fixture(autouse=True)
def clean():
    yield
    session.reset()


def test_explain_ranks_features_and_lists_the_worst_rows(housing):
    train(housing, extra={"n_estimators": 20})
    out = json.loads(session.explain_run("r1"))
    assert out["partition"] == "validation" and out["task"] == "regression"
    ranking = [r["importance"] for r in out["importance"]]
    assert ranking == sorted(ranking, reverse=True)
    assert out["importance"][0]["feature"] in {"area", "rooms", "age", "income", "city"}
    assert len(out["worst"]) == 10
    errors = [abs(w["error"]) for w in out["worst"]]
    assert errors == sorted(errors, reverse=True)
    assert len(out["residuals"]["actual"]) == len(out["residuals"]["predicted"]) > 0


def test_the_worst_rows_come_with_their_values_as_they_are_in_the_file(housing):
    """The numbers the model saw are scaled and filled; the file row and the original values let a person find the row."""
    train(housing, extra={"n_estimators": 20}, split=("split", {"shuffle": True}))
    out = json.loads(session.explain_run("r1"))
    assert out["worst"] and all("fileRow" in w and "original" in w for w in out["worst"])
    for w in out["worst"]:
        row = housing.iloc[w["fileRow"] - 2]  # row 1 of the file is the header
        for column, value in w["original"].items():
            if value is None:
                assert pd.isna(row[column])
            elif isinstance(value, (int, float)):
                assert value == pytest.approx(float(row[column]), abs=1e-3)
            else:
                assert value == str(row[column])
        assert w["actual"] == pytest.approx(float(row["price"]))  # it really is that row
    assert "price" not in out["worst"][0]["original"]  # the answer is shown on its own, not as a column


def test_explain_a_classifier_gives_a_confusion_matrix_that_adds_up(housing):
    _, outcome = train(housing, "logistic_regression", "classification", split=("split", {"strategy": "stratified"}))
    out = json.loads(session.explain_run("r1"))
    total = sum(sum(row) for row in out["confusion"]["matrix"])
    assert total == out["rows"]
    assert {d["class"] for d in out["confusion"]["perClass"]} == {"0", "1"}
    assert set(outcome["classRecall"]) == {"0", "1"}


def test_a_two_class_model_gets_roc_and_precision_recall_curves(housing):
    train(housing, "logistic_regression", "classification", split=("split", {"strategy": "stratified"}))
    out = json.loads(session.explain_run("r1"))
    curves = out["curves"]
    assert curves["positive"] == "1" and 0 < curves["share"] < 1
    roc = curves["roc"]
    assert roc["fpr"][0] == 0 and roc["fpr"][-1] == 1 and roc["tpr"][-1] == 1 and len(roc["fpr"]) == len(roc["tpr"]) <= 120
    assert roc["fpr"] == sorted(roc["fpr"]) and 0.5 < roc["auc"] <= 1
    pr = curves["pr"]
    assert len(pr["recall"]) == len(pr["precision"]) and pr["recall"][0] == 1 and 0 < pr["average"] <= 1


def test_a_number_model_gets_a_histogram_of_its_errors_and_no_curves(housing):
    train(housing, extra={"n_estimators": 20})
    out = json.loads(session.explain_run("r1"))
    hist = out["errorHistogram"]
    assert len(hist["edges"]) == len(hist["counts"]) + 1 and sum(hist["counts"]) == out["rows"]
    assert "curves" not in out


def test_the_test_set_opens_once_and_a_second_look_needs_a_reason(housing):
    train(housing)
    first = json.loads(session.test_run("r1", json.dumps(["rmse", "r2"])))
    assert set(first["test"]) == {"rmse", "r2"} and first["rows"] == 90
    low, high = first["interval"]
    assert low < first["test"]["rmse"] < high
    with pytest.raises(ValueError, match="E_TEST_USED"):
        session.test_run("r1")
    again = json.loads(session.test_run("r1", "[]", "checking after a data fix"))
    assert again["test"]["rmse"] == pytest.approx(first["test"]["rmse"])


def test_new_rows_are_predicted_like_the_rows_the_app_held_back(housing):
    train(housing, extra={"n_estimators": 20})
    held = session._runs["r1"]
    expected = held["model"].predict(held["data"].parts["test"])
    new = housing.iloc[-len(expected):]
    out = json.loads(session.predict_file("r1", new.to_csv(index=False).encode()))
    got = pd.read_csv(io.StringIO(out["csv"]))
    assert out["rows"] == len(expected)
    assert got["prediction"].to_numpy() == pytest.approx(expected)
    assert list(got.columns[: len(new.columns)]) == list(new.columns)
    one = json.loads(session.predict_row("r1", json.dumps(new.iloc[0].to_dict() | {"age": None})))
    assert isinstance(one["prediction"], float)


def test_a_new_file_missing_a_column_is_refused_in_plain_words(housing):
    train(housing)
    with pytest.raises(ValueError, match="E_MISSING_COLUMNS.*'area'"):
        session.predict_file("r1", housing.drop(columns=["area"]).to_csv(index=False).encode())


def test_a_classifier_returns_a_share_for_each_class(housing):
    train(housing, "logistic_regression", "classification", split=("split", {"strategy": "stratified"}))
    out = json.loads(session.predict_file("r1", housing.head(5).to_csv(index=False).encode()))
    assert {"probability_0", "probability_1"} <= set(out["preview"][0])


def test_the_script_the_notebook_and_the_card_are_made_without_a_model(housing):
    pipeline, outcome = train(housing)
    run = {"fileName": "demo", "name": "Demo", "algorithm": "random_forest", "primaryMetric": "rmse", "createdAt": "2026-11-10T10:00:00Z",
           "dataset": {"name": "x.csv", "rows": 600, "fingerprint": "a" * 64}, "metrics": {"validation": outcome["validation"], "test": None},
           "rows": {"train": 420, "validation": 90, "test": 90}}
    files = json.loads(session.export_text(json.dumps(pipeline), json.dumps(run), json.dumps(["script", "notebook", "card"])))["files"]
    assert [f["name"] for f in files] == ["demo.py", "demo.ipynb", "demo-model-card.md"]
    compile(files[0]["content"], "demo.py", "exec")
    assert json.loads(files[1]["content"])["nbformat"] == 4
    card = files[2]["content"]
    for heading in ("# Model card: Demo", "## Data", "## How the data was prepared", "## How well it did", "## Limits"):
        assert heading in card
    assert "The final test has not been run." in card


@pytest.mark.parametrize("algorithm,extra,cutoff", [
    ("random_forest", {"n_estimators": 20}, None), ("gradient_boosting", {"n_estimators": 20}, None), ("mlp", {"epochs": 10, "hidden_layers": [4]}, None),
    ("gradient_boosting", {"n_estimators": 20}, 0.12), ("svm", {}, -0.7),
])
def test_the_bundle_predicts_on_its_own_with_the_same_answers(housing, tmp_path, algorithm, extra, cutoff):
    train(housing, algorithm, "regression" if cutoff is None else "classification", extra)
    new = housing.tail(40)
    inside = pd.read_csv(io.StringIO(json.loads(session.predict_file("r1", new.to_csv(index=False).encode(), json.dumps(cutoff)))["csv"]))
    chosen = cutoff and {"value": cutoff, "kind": "score" if algorithm == "svm" else "probability", "positive": "1", "scores": {}}
    blob = json.loads(session.export_bundle("r1", json.dumps({"fileName": "demo", "name": "Demo", "metrics": {}, "cutoff": chosen})))["files"][0]
    import base64

    folder = tmp_path / "bundle"
    zipfile.ZipFile(io.BytesIO(base64.b64decode(blob["content"]))).extractall(folder)
    assert {"model.pkl", "predict.py", "MODEL_CARD.md", "README.md", "requirements.txt", "columns.txt", "registry.json"} <= {p.name for p in folder.iterdir()}
    new.to_csv(tmp_path / "new.csv", index=False)
    done = subprocess.run([sys.executable, "predict.py", str(tmp_path / "new.csv"), str(tmp_path / "out.csv")], cwd=folder, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr[-1500:]
    outside = pd.read_csv(tmp_path / "out.csv")
    assert outside["prediction"].to_numpy() == pytest.approx(inside["prediction"].to_numpy())
    if cutoff is not None:
        score = outside["score_1" if algorithm == "svm" else "probability_1"]
        assert (outside["prediction"] == (score > cutoff)).all()


def test_saved_cache_entries_bring_a_fresh_session_back_without_rerunning(housing):
    session.reset()
    data = housing.to_csv(index=False).encode()
    session.open_file(data)
    pipeline = make_pipeline([ORDERED, *PREP])
    hashes = hashes_of(pipeline)
    first = json.loads(session.run_early(json.dumps(pipeline), json.dumps(hashes)))
    assert first["ran"]["executed"]
    saved = {k: session.cache_export(k) for k in json.loads(session.cache_keys())}
    session.reset()
    session.open_file(data)
    assert all(session.cache_import(k, v) for k, v in saved.items())
    second = json.loads(session.run_early(json.dumps(pipeline), json.dumps(hashes)))
    assert second["ran"]["executed"] == [] or second["ran"]["executed"] == ["n0"]
    assert second["rows"] == first["rows"]


def test_the_engine_still_starts_without_scikit_learn():
    """The browser loads scikit-learn only when a pipeline needs it, so importing the session must not."""
    code = "import sys; sys.path.insert(0, 'src'); import tabular_studio_nodes.session; print(any(m.split('.')[0] in ('sklearn', 'xgboost') for m in sys.modules))"
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=str(__import__("pathlib").Path(__file__).resolve().parents[1]))
    assert done.stdout.strip() == "False", done.stderr


def test_a_model_trained_on_cached_steps_can_still_prepare_new_rows(housing):
    """When the steps before the model are loaded from the cache, what they learned must come along."""
    session.reset()
    data = housing.to_csv(index=False).encode()
    session.open_file(data)
    steps = [ORDERED, *PREP, ("model", {"algorithm": "linear_regression"}), ("validate", {"method": "holdout"})]
    early = make_pipeline(steps[:4])
    session.run_early(json.dumps(early), json.dumps(hashes_of(early)))
    full = make_pipeline(steps)
    outcome = json.loads(session.run_train(json.dumps(full), json.dumps(hashes_of(full)), "r1", "off", lambda _: None))
    assert outcome["ran"]["reused"] == ["n4"], "the last preparation step should have come from the cache"
    new = housing.tail(10)
    held = session._runs["r1"]
    expected = held["model"].predict(held["data"].parts["test"].tail(10))
    got = json.loads(session.predict_file("r1", new.to_csv(index=False).encode()))
    assert [r["prediction"] for r in got["preview"]] == pytest.approx(list(expected))


def test_the_learned_steps_survive_saving_and_restoring_the_cache(housing):
    session.reset()
    data = housing.to_csv(index=False).encode()
    session.open_file(data)
    steps = [ORDERED, *PREP, ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})]
    early = make_pipeline(steps[:4])
    session.run_early(json.dumps(early), json.dumps(hashes_of(early)))
    saved = {k: session.cache_export(k) for k in json.loads(session.cache_keys())}
    session.reset()
    session.open_file(data)
    for k, v in saved.items():
        assert session.cache_import(k, v)
    full = make_pipeline(steps)
    outcome = json.loads(session.run_train(json.dumps(full), json.dumps(hashes_of(full)), "r2", "off", lambda _: None))
    assert outcome["ran"]["reused"] == ["n4"]
    assert json.loads(session.predict_row("r2", json.dumps(housing.iloc[0].to_dict())))["prediction"] > 0
