"""The cut-off of a two-class model: what the page is sent, and what follows a chosen one."""

import io
import json

import pandas as pd
import pytest
from sklearn import metrics as skm
from tabular_studio_nodes import session
from tabular_studio_nodes.cutoff import positive_scores, with_cutoff
from tabular_studio_nodes.modelcard import model_card
from test_finish import clean, train  # noqa: F401 - `clean` empties the session after each test

STRATIFIED = ("split", {"strategy": "stratified"})
CLASSIFIERS = {
    "logistic_regression": {}, "decision_tree": {"max_depth": 4}, "random_forest": {"n_estimators": 15}, "extra_trees": {"n_estimators": 15},
    "adaboost": {"n_estimators": 15}, "hist_gradient_boosting": {"max_iter": 15}, "lightgbm": {"n_estimators": 15}, "gradient_boosting": {"n_estimators": 15},
    "bagging": {"n_estimators": 6}, "voting": {"voting": "soft", "members": ["linear", "decision_tree"]}, "stacking": {"members": ["linear", "decision_tree"], "cv": 3},
    "mlp": {"epochs": 10, "hidden_layers": [6]}, "knn": {"n_neighbors": 4}, "svm": {}, "naive_bayes": {}, "dummy": {},
}


def classify(housing, algorithm="logistic_regression", extra=None):
    return train(housing, algorithm, "classification", extra, split=STRATIFIED)


def explained():
    return json.loads(session.explain_run("r1"))


@pytest.mark.parametrize("algorithm", list(CLASSIFIERS))
def test_the_rows_sent_count_up_to_the_models_own_answers(housing, algorithm):
    """Counting at the model's own cut-off gives its own confusion matrix, so the slider starts at the truth."""
    classify(housing, algorithm, CLASSIFIERS[algorithm])
    out = explained()
    sent = out["cutoff"]
    assert sent["kind"] == ("score" if algorithm == "svm" else "probability") and sent["positive"] == "1"
    assert len(sent["scores"]) == len(sent["truth"]) == out["rows"]
    called = [int(s > sent["own"]) for s in sent["scores"]]
    assert skm.confusion_matrix(sent["truth"], called).tolist() == out["confusion"]["matrix"]


def test_no_cut_off_without_scores_or_two_classes_or_validation_rows(housing):
    classify(housing, "voting", {"voting": "hard", "members": ["linear", "naive_bayes", "decision_tree"]})
    assert explained()["cutoff"] is None
    train(housing, "logistic_regression", "classification", split=("split", {"strategy": "stratified", "ratios": [0.8, 0.0, 0.2]}), method="kfold")
    assert explained()["cutoff"] is None  # the training rows would flatter any cut-off
    train(housing)
    assert "cutoff" not in explained()
    with pytest.raises(ValueError, match="two classes"):
        with_cutoff(session._runs["r1"]["model"], 0.4)


@pytest.mark.parametrize("algorithm, cutoff", [("logistic_regression", 0.2), ("svm", -0.4), ("gradient_boosting", 0.3)])
def test_the_test_and_new_rows_follow_a_chosen_cut_off(housing, algorithm, cutoff):
    classify(housing, algorithm, CLASSIFIERS[algorithm])
    held = session._runs["r1"]
    rows = held["data"].parts["test"]
    truth, called = rows["expensive"], (positive_scores(held["model"], rows) > cutoff).astype(int)
    names = json.dumps(["precision", "recall", "f1", "accuracy", "roc_auc"])
    own = json.loads(session.test_run("r1", names))
    at = json.loads(session.test_run("r1", names, "a new cut-off", json.dumps(cutoff)))
    assert at["test"]["precision"] == pytest.approx(skm.precision_score(truth, called))
    assert at["test"]["recall"] == pytest.approx(skm.recall_score(truth, called))
    assert at["test"]["recall"] > own["test"]["recall"] and at["test"]["roc_auc"] == own["test"]["roc_auc"]

    data = housing.to_csv(index=False).encode()
    answers = pd.read_csv(io.StringIO(json.loads(session.predict_file("r1", data, json.dumps(cutoff)))["csv"]))
    score = answers["score_1" if algorithm == "svm" else "probability_1"]
    assert (answers["prediction"] == (score > cutoff)).all()
    assert (answers["prediction"] != pd.read_csv(io.StringIO(json.loads(session.predict_file("r1", data))["csv"]))["prediction"]).any()
    between = int(((score > cutoff) & (score < explained()["cutoff"]["own"])).to_numpy().argmax())
    row = json.dumps(json.loads(housing.iloc[[between]].to_json(orient="records"))[0])
    assert json.loads(session.predict_row("r1", row))["prediction"] == 0
    assert json.loads(session.predict_row("r1", row, json.dumps(cutoff)))["prediction"] == 1


def test_the_model_card_names_the_cut_off_and_judges_the_test_by_it(housing):
    pipeline, _ = classify(housing)
    run = {"primaryMetric": "f1", "metrics": {"validation": {"f1": 0.9}, "test": {"f1": 0.6}}}
    chosen = {"value": 0.3, "kind": "probability", "positive": "1", "scores": {"f1": 0.61}}
    assert "clearly worse" in model_card(pipeline, run) and "cut-off" not in model_card(pipeline, run)
    card = model_card(pipeline, {**run, "cutoff": chosen})
    assert "when its probability for that class is above **0.3**" in card and "| F1 | 0.61 |" in card
    assert "clearly worse" not in card
