"""Explaining, testing, predicting and exporting a trained model."""

import base64
import io
import json
import subprocess
import sys
import zipfile

import numpy as np
import pandas as pd
import pytest
from helpers import HOUSING_COLUMNS, make_pipeline
from tabular_studio_nodes import session
from tabular_studio_nodes.apply import required_columns
from test_custom import code_step
from test_run_train import hashes_of

CLASSIFY = [dict(c, role="exclude" if c["name"] == "price" else "target" if c["name"] == "expensive" else c["role"]) for c in HOUSING_COLUMNS]
PREP = [("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("scale", {})]
# no shuffling: the test rows are the last rows of the file, so the same rows can be sent back as "new" data
ORDERED = ("split", {"shuffle": False})


def train(housing, algorithm="random_forest", task="regression", extra=None, run_id="r1", split=ORDERED, method="holdout", prep=PREP, columns=None):
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    steps = [split, *prep, ("model", {"algorithm": algorithm, **(extra or {})}), ("validate", {"method": method})]
    pipeline = make_pipeline(steps, task=task, columns=columns or (CLASSIFY if task == "classification" else None))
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


def unpacked(folder, chosen=None):
    """The exported bundle, unzipped into `folder`."""
    blob = json.loads(session.export_bundle("r1", json.dumps({"fileName": "demo", "name": "Demo", "metrics": {}, "cutoff": chosen})))["files"][0]
    zipfile.ZipFile(io.BytesIO(base64.b64decode(blob["content"]))).extractall(folder)
    return folder


def bundle_answers(folder, new):
    """What the bundle's own predict.py says about these rows."""
    new.to_csv(folder / "new.csv", index=False)
    done = subprocess.run([sys.executable, "predict.py", "new.csv", "out.csv"], cwd=folder, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr[-1500:]
    return pd.read_csv(folder / "out.csv")


def predicted(new, cutoff=None):
    return pd.read_csv(io.StringIO(json.loads(session.predict_file("r1", new.to_csv(index=False).encode(), json.dumps(cutoff)))["csv"]))


DATE_PART = ("derive_feature", {"kind": "date_part", "newName": "moved_year", "sourceColumns": ["moved_in"], "datePart": "year"})
NEEDED = ["area", "rooms", "age", "income", "city"]


def reading(expression, mode="each"):
    state = "def fit(train):\n    return 0\n\n\n" if mode == "learn" else ""
    return code_step(f"{state}def transform(df{', state' if state else ''}):\n    {expression}\n    return df\n", mode)


def dropping(column):
    return ("drop_columns", {"columns": [column]})


@pytest.mark.parametrize("steps, extra", [
    ([DATE_PART], ["moved_in"]),
    ([DATE_PART, dropping("moved_in")], ["moved_in"]),  # removed only after it was read
    ([dropping("moved_in"), DATE_PART], []),
    ([reading("df['n'] = df['moved_in']")], ["moved_in"]),
    ([reading("df['n'] = df['moved_in']", "learn")], ["moved_in"]),
    ([reading("df['n'] = df['moved_in']", "train")], []),
    ([reading("pass  # 'moved_in' and \"id\" are only spoken of")], []),
    ([reading("df['n'] = df['price']")], []),  # the target is never asked for
], ids=["date part", "read then dropped", "dropped then read", "own code", "own code that learns", "training rows only", "comment", "target"])
def test_a_new_file_needs_every_column_a_step_reads(steps, extra):
    wanted = [c["name"] for c in HOUSING_COLUMNS if c["name"] in NEEDED + extra]  # in the order of the file
    assert required_columns(make_pipeline([("split", {}), *steps, ("model", {"algorithm": "ridge"})])) == wanted


def test_a_date_that_was_split_and_left_out_is_still_asked_for(housing, tmp_path):
    train(housing, "ridge", prep=[DATE_PART, *PREP])
    wanted = [*NEEDED, "moved_in"]
    out = json.loads(session.explain_run("r1"))
    assert out["needs"] == wanted
    why = json.loads(session.explain_answer("r1", json.dumps({"row": out["worst"][0]["row"]})))
    assert [c["column"] for c in why["columns"]].count("moved_in") == 1
    assert (unpacked(tmp_path) / "columns.txt").read_text().split() == wanted
    with pytest.raises(ValueError, match="E_MISSING_COLUMNS.*'moved_in'"):
        session.predict_file("r1", housing.drop(columns=["moved_in"]).to_csv(index=False).encode())


def moving(*lines):
    return code_step("def transform(df):\n" + "".join(f"    {line}\n" for line in lines))


NUMBERS = "n = df.select_dtypes('number').columns.difference([TARGET])"
MOVES = {
    "sorted": [moving("return df.sort_values('area')")],
    "sorted and numbered again": [moving("return df.sort_values('area', ignore_index=True)")],
    "sorted within a sorted column": [moving("return df.sort_values(['rooms', 'area'], ignore_index=True)")],
    "sorted, then numbered again": [moving("return df.sort_values('area')"), moving("return df.reset_index(drop=True)")],
    "an index of its own": [moving("return df.set_index('id')")],
    "only some columns": [moving("return df[[c for c in df if c in ('area', 'rooms', 'age', 'income', TARGET) or c.startswith('city')]].sort_values('area')")],
    "lists in a column": [moving("df['moved_in'] = df['moved_in'].str.split('-')", "return df.sort_values('area')")],
    "every number turned round": [moving(NUMBERS, "df[n] = -df[n]", "return df")],
    "every number a wave": [moving(NUMBERS, "df[n] = np.sin(df[n])", "return df")],
    "sorted, every number changed": [moving(NUMBERS, "df[n] = -df[n]", "return df.sort_values('area')")],
    "another target": [moving("if TARGET in df:", "    df[TARGET] = np.log1p(df[TARGET])", "return df")],
}


@pytest.mark.parametrize("steps", MOVES.values(), ids=MOVES.keys())
def test_answers_stay_with_their_rows_whatever_own_code_does_to_the_order(housing, tmp_path, steps):
    """Each answer has to be the one the same row gets when it is asked about alone."""
    # Equal targets cannot tell rows apart. The ids of the new rows count from 0, but not in the order of the rows.
    homes = housing.assign(price=housing["price"].where(housing.index < 420, 200))
    train(homes, "ridge", prep=[*PREP[:2], *steps])
    new = housing.tail(40).sort_values("rooms").assign(id=np.random.default_rng(0).permutation(40))
    alone = [predicted(new.iloc[[i]])["prediction"][0] for i in range(0, 40, 8)]
    assert predicted(new)["prediction"][::8].tolist() == pytest.approx(alone)
    assert bundle_answers(unpacked(tmp_path), new)["prediction"].to_numpy() == pytest.approx(predicted(new)["prediction"].to_numpy())
    worst = json.loads(session.explain_run("r1"))["worst"]
    assert worst and all(w["original"]["area"] == pytest.approx(homes["area"][w["row"]]) and w["fileRow"] == w["row"] + 2 for w in worst)
    for w in worst[:3]:
        assert json.loads(session.explain_answer("r1", json.dumps({"row": w["row"]})))["answer"] == pytest.approx(w["predicted"], rel=1e-4)


def test_a_column_only_own_code_names_is_asked_for_but_not_insisted_on(housing):
    train(housing, "ridge", prep=[*PREP, moving("return df.drop(columns=['id'], errors='ignore')")])
    assert "id" in json.loads(session.explain_run("r1"))["needs"]
    assert len(predicted(housing.tail(5).drop(columns=["id"]))) == 5


def test_a_yes_or_no_column_with_empty_cells_can_be_typed_into_the_form(housing):
    garage = pd.Series([(True, False, None)[i % 3] for i in range(len(housing))])
    homes = housing.assign(garage=garage, price=housing["price"] + 100 * garage.eq(True))
    columns = [*HOUSING_COLUMNS, {"name": "garage", "dtype": "category", "role": "feature"}]
    train(homes, "ridge", prep=[*PREP[:1], ("encode", {"columns": ["city", "garage"]}), PREP[2]], columns=columns)
    row = json.loads(homes.iloc[[0]].to_json(orient="records"))[0]
    typed = {text: json.loads(session.predict_row("r1", json.dumps(row | {"garage": text})))["prediction"] for text in ("True", "False")}
    in_file = predicted(homes.iloc[[0, 1]].assign(area=row["area"], rooms=row["rooms"], age=row["age"], income=row["income"], city=row["city"]))
    assert [typed["True"], typed["False"]] == pytest.approx(in_file["prediction"].tolist())
    assert typed["True"] - typed["False"] > 50


@pytest.mark.parametrize("other, kept", [(b"a,b\n1,2\n3,4\n", False), (b"", True)], ids=["another file", "one that does not open"])
def test_opening_another_file_forgets_the_models(housing, other, kept):
    train(housing, "ridge")
    try:
        session.open_file(other)
    except ValueError:
        assert kept
    assert session.has_run("r1") is kept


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
    inside = predicted(new, cutoff)
    chosen = cutoff and {"value": cutoff, "kind": "score" if algorithm == "svm" else "probability", "positive": "1", "scores": {}}
    folder = unpacked(tmp_path / "bundle", chosen)
    assert {"model.pkl", "predict.py", "MODEL_CARD.md", "README.md", "requirements.txt", "columns.txt", "registry.json"} <= {p.name for p in folder.iterdir()}
    outside = bundle_answers(folder, new)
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


def facts(run_id="r1", **run):
    return json.loads(session.run_facts(run_id, json.dumps(run)))


def test_the_report_facts_are_the_runs_own_and_match_the_model_card(housing):
    pipeline, outcome = train(housing, extra={"n_estimators": 5})
    real = {name: len(part) for name, part in session._runs["r1"]["data"].parts.items()}
    assert sum(real.values()) == len(housing) and min(real.values()) > 0
    # what the page holds may belong to a split that was changed since the model was trained
    run = {"rows": {"train": 7, "validation": 3, "test": 1}, "metrics": {"validation": outcome["validation"]}, "primaryMetric": "rmse"}
    found = facts(**run)
    assert found["rows"] == real
    card = json.loads(session.export_text(json.dumps(pipeline), json.dumps({**run, "rows": real}), '["card"]'))["files"][0]["content"]
    section = lambda title: card.split(f"## {title}\n\n")[1].split("\n\n")[0].splitlines()
    assert section("How the data was prepared") == [f"{i}. {step}" for i, step in enumerate(found["steps"], start=1)]
    assert len(found["steps"]) == len(pipeline["nodes"])
    assert section("Limits") == [f"- {limit}" for limit in found["limits"]]
    assert found["libraries"]["python"] and found["libraries"]["scikit-learn"]


def test_the_bundles_card_counts_the_rows_the_model_was_trained_with(housing, tmp_path):
    train(housing, extra={"n_estimators": 5})
    real = facts()["rows"]
    blob = json.loads(session.export_bundle("r1", json.dumps({"fileName": "demo", "metrics": {}, "rows": {"train": 7}})))["files"][0]
    zipfile.ZipFile(io.BytesIO(base64.b64decode(blob["content"]))).extractall(tmp_path)
    card = (tmp_path / "MODEL_CARD.md").read_text(encoding="utf-8")
    assert f"- Rows used: train {real['train']}, validation {real['validation']}, test {real['test']}\n" in card


def test_the_report_facts_count_an_empty_part_as_zero(housing):
    train(housing, algorithm="ridge", split=("split", {"ratios": [0.8, 0, 0.2]}), method="kfold")
    rows = facts()["rows"]
    assert rows["validation"] == 0 and rows["train"] + rows["test"] == len(housing)


def test_the_limits_count_validation_rows_only_when_models_were_compared_on_them(housing):
    small = {"ratios": [0.9, 0.05, 0.05]}
    few = lambda outcome: [x for x in facts(metrics={"folds": outcome["folds"]})["limits"] if "used to compare models" in x]
    assert len(few(train(housing, algorithm="ridge", split=("split", small))[1])) == 1
    assert few(train(housing, algorithm="ridge", split=("split", small), method="kfold")[1]) == []


def test_the_limits_warn_only_about_the_columns_the_model_got(housing):
    homes = housing.copy()
    homes["area"] = homes["area"].where(homes.index % 3 > 0)
    # left out by its role, and by a step before the model
    homes["moved_in"] = homes["moved_in"].where(homes.index % 2 > 0)
    homes["income"] = homes["income"].where(homes.index % 2 > 0)
    train(homes, algorithm="ridge", prep=[("drop_columns", {"columns": ["income"]}), ("impute", {"columns": ["age", "area"]}), *PREP[1:]])
    warned = [line for line in facts()["limits"] if "is empty in" in line]
    assert len(warned) == 1 and warned[0].startswith("'area'")
    # a date read by a step reaches the model in parts, though the column itself is left out
    part = ("derive_feature", {"kind": "date_part", "sourceColumns": ["moved_in"], "datePart": "year", "newName": "moved_year"})
    homes["moved_in"] = homes["moved_in"].where(homes.index % 2 > 0)
    train(homes, algorithm="ridge", prep=[part, ("impute", {"columns": ["age", "area", "income", "moved_year"]}), *PREP[1:]])
    assert any(line.startswith("'moved_in'") for line in facts()["limits"])


def test_a_training_outcome_has_the_rows_of_its_split(housing):
    _, outcome = train(housing, algorithm="ridge")
    assert outcome["rows"] == facts()["rows"] and sum(outcome["rows"].values()) == len(housing)


def test_the_limits_of_a_number_model_name_no_value_of_a_row(housing):
    # whole prices with few different values, and one that only a single row has
    homes = housing.copy()
    homes["price"] = np.resize([100, 200, 300], len(homes))
    homes.loc[7, "price"] = 98765
    train(homes, algorithm="ridge")
    found = facts()
    assert not [line for line in found["limits"] + found["steps"] if "98765" in line]
