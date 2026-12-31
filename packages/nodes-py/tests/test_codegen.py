"""The generated script must give the same scores as the engine, on the same file."""

import json
import subprocess
import sys

import pandas as pd
import pytest
from helpers import HOUSING_COLUMNS, make_pipeline
from tabular_studio_nodes import session
from tabular_studio_nodes.codegen import to_notebook, to_script
from tabular_studio_nodes.context import Ctx
from tabular_studio_nodes.cutoff import with_cutoff
from tabular_studio_nodes.steps_model import compute_metrics
from test_finish import train
from test_run_train import hashes_of

CLASSIFY = [dict(c, role="exclude" if c["name"] == "price" else "target" if c["name"] == "expensive" else c["role"]) for c in HOUSING_COLUMNS]
PREP = [("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("scale", {})]


def engine_scores(housing, pipeline):
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    outcome = json.loads(session.run_train(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), "r", "off", lambda _: None))
    session.reset()
    assert outcome["status"] == "succeeded", outcome
    return outcome["validation"]


def run_script(tmp_path, housing, source):
    """What the generated script prints, as {title: scores}."""
    data = tmp_path / "data.csv"
    housing.to_csv(data, index=False)
    code = tmp_path / "run.py"
    code.write_text(source)
    done = subprocess.run([sys.executable, str(code), str(data)], capture_output=True, text=True, cwd=tmp_path)
    assert done.returncode == 0, done.stderr[-1500:] + "\n" + source
    lines = [line.partition(" {") for line in done.stdout.splitlines()]
    return {title: json.loads(brace.strip() + rest) for title, brace, rest in lines if brace}


def script_scores(tmp_path, housing, pipeline):
    return next(scores for title, scores in run_script(tmp_path, housing, to_script(pipeline)).items() if title.startswith("Validation scores"))


TEMPLATES = {t["id"]: t for t in json.loads((__import__("pathlib").Path(__file__).resolve().parents[3] / "packages/registry/data/code-templates.json").read_text())}


def own(template_id, **change):
    t = TEMPLATES[template_id]
    return ("custom_code", {"code": t["code"], "mode": t["mode"], "placement": t["placement"], **change})


CASES = {
    "constant-guess": ([("split", {})] + PREP + [("model", {"algorithm": "dummy"}), ("validate", {"method": "holdout"})], "regression", None),
    "constant-guess-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "dummy"}), ("validate", {"method": "stratified_kfold", "k": 3})], "classification", CLASSIFY),
    "forest": ([("split", {})] + PREP + [("model", {"algorithm": "random_forest", "n_estimators": 20, "max_depth": 6}), ("validate", {"method": "holdout"})], "regression", None),
    "ridge-kfold": ([("split", {})] + PREP + [("model", {"algorithm": "ridge"}), ("validate", {"method": "kfold", "k": 4, "shuffle": True})], "regression", None),
    "boosting": ([("split", {})] + PREP + [("model", {"algorithm": "gradient_boosting", "n_estimators": 40}), ("validate", {"method": "holdout"})], "regression", None),
    "mlp": ([("split", {})] + PREP + [("model", {"algorithm": "mlp", "epochs": 30, "hidden_layers": [8]}), ("validate", {"method": "holdout"})], "regression", None),
    "mlp-kfold": ([("split", {})] + PREP + [("model", {"algorithm": "mlp", "epochs": 30, "hidden_layers": [8]}), ("validate", {"method": "kfold", "k": 3})], "regression", None),
    "tree-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "decision_tree", "max_depth": 4}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "logistic": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "logistic_regression"}), ("validate", {"method": "stratified_kfold", "k": 3})], "classification", CLASSIFY),
    "elastic-net": ([("split", {})] + PREP + [("model", {"algorithm": "elastic_net", "alpha": 0.1, "l1_ratio": 0.3}), ("validate", {"method": "holdout"})], "regression", None),
    "extra-trees": ([("split", {})] + PREP + [("model", {"algorithm": "extra_trees", "n_estimators": 20, "max_depth": 6}), ("validate", {"method": "holdout"})], "regression", None),
    "adaboost-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "adaboost", "n_estimators": 20}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "hist-boosting-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "hist_gradient_boosting", "max_iter": 30, "class_weight": "balanced"}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "lightgbm": ([("split", {})] + PREP + [("model", {"algorithm": "lightgbm", "n_estimators": 30, "num_leaves": 8, "subsample": 0.8}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-tree-and-forest": ([("split", {})] + PREP + [("model", {"algorithm": "random_forest", "n_estimators": 15, "criterion": "friedman_mse", "min_samples_split": 6,
                                                       "max_leaf_nodes": 12, "ccp_alpha": 0.001, "max_samples": 0.7}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-decision-tree": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "decision_tree", "max_features": "sqrt", "splitter": "random", "max_leaf_nodes": 9,
                                                                                  "class_weight": "balanced", "criterion": "entropy"}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "tuned-linear-family": ([("split", {})] + PREP + [("model", {"algorithm": "elastic_net", "alpha": 0.05, "selection": "random", "positive": True, "fit_intercept": True, "tol": 1e-6}),
                                                  ("validate", {"method": "holdout"})], "regression", None),
    "tuned-ridge-solver": ([("split", {})] + PREP + [("model", {"algorithm": "ridge", "solver": "lsqr", "tol": 1e-6}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-svm-regression": ([("split", {})] + PREP + [("model", {"algorithm": "svm", "epsilon": 0.5, "shrinking": False, "tol": 0.01}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-svm-classification": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "svm", "class_weight": "balanced", "shrinking": False}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "tuned-knn": ([("split", {})] + PREP + [("model", {"algorithm": "knn", "neighbor_search": "brute", "leaf_size": 10}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-boosting": ([("split", {})] + PREP + [("model", {"algorithm": "gradient_boosting", "n_estimators": 30, "min_child_weight": 3, "colsample_bytree": 0.7, "gamma": 0.5, "reg_alpha": 0.2, "reg_lambda": 2}),
                                              ("validate", {"method": "holdout"})], "regression", None),
    "tuned-adaboost": ([("split", {})] + PREP + [("model", {"algorithm": "adaboost", "n_estimators": 20, "max_depth": 3, "loss": "square"}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-hist-and-lightgbm": ([("split", {})] + PREP + [("model", {"algorithm": "hist_gradient_boosting", "max_iter": 30, "max_leaf_nodes": 8, "max_bins": 64}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-lightgbm": ([("split", {})] + PREP + [("model", {"algorithm": "lightgbm", "n_estimators": 30, "min_split_gain": 0.1, "max_bin": 63}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-mlp": ([("split", {})] + PREP + [("model", {"algorithm": "mlp", "epochs": 20, "hidden_layers": [6], "tol": 0.01}), ("validate", {"method": "holdout"})], "regression", None),
    "tuned-logistic": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "logistic_regression", "fit_intercept": False, "tol": 0.001, "max_iter": 200}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "bagging-trees": ([("split", {})] + PREP + [("model", {"algorithm": "bagging", "n_estimators": 8, "max_samples": 0.8}), ("validate", {"method": "holdout"})], "regression", None),
    "bagging-knn-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "bagging", "base_model": "knn", "n_estimators": 5}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "voting-regression": ([("split", {})] + PREP + [("model", {"algorithm": "voting", "members": ["linear", "decision_tree", "knn"]}), ("validate", {"method": "holdout"})], "regression", None),
    "voting-hard-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "voting", "voting": "hard", "members": ["linear", "naive_bayes", "decision_tree"]}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "stacking-regression": ([("split", {})] + PREP + [("model", {"algorithm": "stacking", "members": ["linear", "extra_trees"], "cv": 3, "passthrough": True}), ("validate", {"method": "holdout"})], "regression", None),
    "stacking-classifier": ([("split", {"strategy": "stratified"})] + PREP + [("model", {"algorithm": "stacking", "members": ["linear", "decision_tree"], "cv": 3}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "knn-svm-style": ([("split", {})] + PREP + [("model", {"algorithm": "knn", "n_neighbors": 7}), ("validate", {"method": "holdout"})], "regression", None),
    "data-steps": (
        [("drop_duplicates", {}), ("filter_rows", {"column": "area", "operator": ">", "value": 40}),
         ("derive_feature", {"kind": "ratio", "newName": "income_per_room", "sourceColumns": ["income", "rooms"]}),
         ("split", {"strategy": "random", "ratios": [0.6, 0.2, 0.2]}),
         ("derive_feature", {"kind": "bin", "newName": "age_bin", "sourceColumns": ["age"], "bins": 4}),
         ("impute", {"columns": ["age", "income", "rooms", "area", "income_per_room", "age_bin"], "strategy": "median", "addMissingIndicator": True}),
         ("handle_outliers", {"columns": ["income"], "method": "iqr", "threshold": 1.5, "action": "clip"}),
         ("encode", {"columns": ["city"], "method": "frequency"}),
         ("select_features", {"method": "variance"}),
         ("scale", {"method": "robust"}),
         ("model", {"algorithm": "linear_regression"}), ("validate", {"method": "holdout"})], "regression", None),
    "iterative-hashing-cyclical-mutual-info": (
        [("split", {}),
         ("impute", {"columns": ["age", "income", "rooms", "area"], "strategy": "iterative"}),
         ("derive_feature", {"kind": "cyclical", "newName": "age_cycle", "sourceColumns": ["age"], "period": 80}),
         ("encode", {"columns": ["city"], "method": "hashing", "hashBuckets": 4}),
         ("select_features", {"method": "mutual_info", "k": 5}),
         ("scale", {"method": "quantile_normal"}),
         ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
    "yeo-johnson-rfe": (
        [("split", {})] + PREP[:2] + [("select_features", {"method": "rfe", "k": 5}), ("scale", {"method": "yeojohnson"}),
         ("model", {"algorithm": "linear_regression"}), ("validate", {"method": "holdout"})], "regression", None),
    "quantile-classifier": (
        [("split", {"strategy": "stratified"})] + PREP[:2] + [("select_features", {"method": "rfe", "k": 4}), ("scale", {"method": "quantile_uniform"}),
         ("model", {"algorithm": "logistic_regression"}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "target-encoding-regression": (
        [("split", {})] + PREP[:1] + [("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"], "method": "target", "smooth": 5, "cv": 4}), ("scale", {}),
         ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
    "target-encoding-classifier": (
        [("split", {"strategy": "stratified"})] + PREP[:1] + [("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"], "method": "target"}), ("scale", {}),
         ("model", {"algorithm": "logistic_regression"}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "isolation-forest-remove-and-lag-rolling": (
        [("split", {}), ("impute", {"columns": ["age", "income", "rooms", "area"], "strategy": "median"}),
         ("handle_outliers", {"columns": ["income", "rooms", "area"], "method": "isolation_forest", "contamination": 0.1, "action": "remove"}),
         ("derive_feature", {"kind": "lag", "newName": "income_before", "sourceColumns": ["income"], "periods": 2}),
         ("derive_feature", {"kind": "rolling_mean", "newName": "rooms_avg", "sourceColumns": ["rooms"], "window": 4}),
         ("impute", {"columns": ["income_before", "rooms_avg"], "strategy": "median"}),
         ("encode", {"columns": ["city"]}), ("scale", {}), ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
    "local-outlier-factor-remove": (
        [("split", {}), ("impute", {"columns": ["age", "income", "rooms", "area"], "strategy": "median"}),
         ("handle_outliers", {"columns": ["income", "rooms", "area"], "method": "local_outlier_factor", "contamination": 0.08, "neighbors": 12, "action": "remove"}),
         ("encode", {"columns": ["city"]}), ("scale", {}), ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
    "isolation-forest-flag": (
        [("split", {}), ("impute", {"columns": ["age", "income", "rooms", "area"], "strategy": "mean"}),
         ("handle_outliers", {"columns": ["income", "rooms", "area"], "method": "isolation_forest", "action": "flag"}),
         ("encode", {"columns": ["city"]}), ("scale", {}), ("model", {"algorithm": "linear_regression"}), ("validate", {"method": "holdout"})], "regression", None),
    "own-code-formula-each": (
        [("split", {})] + PREP + [own("expression"), ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
    "own-code-learned-limits": (
        [("split", {})] + PREP + [own("clip_learned"), ("model", {"algorithm": "linear_regression"}), ("validate", {"method": "holdout"})], "regression", None),
    "own-code-smote-and-filter": (
        [("split", {"strategy": "stratified"})] + PREP + [own("keep_rows"), own("smote"), ("model", {"algorithm": "logistic_regression"}), ("validate", {"method": "holdout"})], "classification", CLASSIFY),
    "own-code-with-a-multiline-string": (
        [("split", {})] + PREP + [("custom_code", {"mode": "each", "code": "def transform(df):\n    note = \"\"\"two\n  lines\"\"\"\n    df['n'] = len(note)\n    return df\n"}),
         ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
    "pca-outliers-remove": (
        [("split", {})] + PREP[:2] + [("handle_outliers", {"columns": ["income"], "method": "zscore", "threshold": 3, "action": "remove"}),
         ("scale", {}), ("reduce_dimensions", {"n_components": 4}), ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})], "regression", None),
}


@pytest.mark.parametrize("name", list(CASES))
def test_the_script_gives_the_same_scores_as_the_app(name, housing, tmp_path):
    steps, task, columns = CASES[name]
    pipeline = make_pipeline(steps, task=task, columns=columns)
    if task == "classification":
        pipeline["task"]["primaryMetric"] = "accuracy"
    expected = engine_scores(housing, pipeline)
    got = script_scores(tmp_path, housing, pipeline)
    for metric, value in expected.items():
        if value is None:  # a score the model cannot give (no probabilities for hard voting): both sides say so
            assert got[metric] is None, (metric, got, expected)
            continue
        assert got[metric] == pytest.approx(value, rel=1e-6, abs=1e-9), (metric, got, expected)


def test_the_script_reads_dates_yes_no_targets_and_single_rows_as_the_app_does(housing, tmp_path):
    frame = housing.assign(moved_in=pd.to_datetime(housing["moved_in"]).dt.strftime("%d/%m/%Y"),
                           expensive=[None if i % 9 == 0 else bool(v) for i, v in enumerate(housing["expensive"])])
    month = ("derive_feature", {"kind": "date_part", "newName": "month", "sourceColumns": ["moved_in"], "datePart": "month"})
    by_time = ("split", {"strategy": "time", "timeColumn": "moved_in"})
    checked = [("model", {"algorithm": "logistic_regression"}), ("validate", {"method": "holdout"})]
    known = ("filter_rows", {"column": "expensive", "operator": "not_null"})
    early = [("derive_feature", {**month[1], "newName": "day", "datePart": "day"}), ("filter_rows", {"column": "day", "operator": "<=", "value": 12})]
    for steps in ([known, month, by_time, *PREP, *checked], [known, *early, by_time, month, *PREP, *checked]):
        pipeline = make_pipeline(steps, "classification", CLASSIFY)
        assert script_scores(tmp_path, frame, pipeline) == pytest.approx(engine_scores(frame, pipeline), rel=1e-6)
    # a round for each training row: a single row has no R2
    few = make_pipeline([("split", {}), *PREP, ("model", {"algorithm": "ridge"}), ("validate", {"method": "kfold", "k": 6})])
    expected = engine_scores(housing.head(8), few)
    assert expected["r2"] is None
    got = script_scores(tmp_path, housing.head(8), few)
    assert got["r2"] is None and got["rmse"] == pytest.approx(expected["rmse"], rel=1e-6)


@pytest.mark.parametrize("algorithm, cutoff", [("gradient_boosting", 0.12), ("svm", -0.7)])
def test_the_script_gives_the_same_scores_at_a_chosen_cut_off(algorithm, cutoff, housing, tmp_path):
    names = ["accuracy", "f1", "roc_auc"]
    pipeline, outcome = train(housing, algorithm, "classification", split=("split", {"strategy": "stratified"}))
    held = session._runs["r1"]
    at = with_cutoff(held["model"], cutoff)
    chosen = {"value": cutoff, "kind": "probability", "positive": 'a "quoted"\nname', "scores": {}}
    source = to_script(pipeline, {"cutoff": chosen})
    assert "RUN_FINAL_TEST = False" in source
    got = run_script(tmp_path, housing, source.replace("RUN_FINAL_TEST = False", "RUN_FINAL_TEST = True"))
    assert got["Validation scores"] == pytest.approx({n: outcome["validation"][n] for n in names}, rel=1e-6)  # still at the model's own
    assert got["Scores at the cut-off"] == pytest.approx(compute_metrics(at, held["data"].parts["validation"], names, Ctx.from_pipeline(pipeline)), rel=1e-6)
    assert got["Test scores"] == pytest.approx(json.loads(session.test_run("r1", json.dumps(names), cutoff_json=json.dumps(cutoff)))["test"], rel=1e-6)
    assert got["Scores at the cut-off"]["f1"] != got["Validation scores"]["f1"]
    session.reset()


def test_the_notebook_is_valid_and_has_one_markdown_and_code_cell_per_section():
    pipeline = make_pipeline([("split", {})] + PREP + [("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})])
    book = json.loads(to_notebook(pipeline))
    assert book["nbformat"] == 4
    kinds = [c["cell_type"] for c in book["cells"]]
    assert kinds[0] == "markdown" and kinds.count("code") == (len(kinds) - 1) // 2
    compile("\n".join("".join(c["source"]) for c in book["cells"] if c["cell_type"] == "code"), "notebook", "exec")


def test_learning_steps_before_the_split_cannot_be_written_out():
    pipeline = make_pipeline([("scale", {}), ("split", {}), ("model", {"algorithm": "ridge"})])
    with pytest.raises(ValueError):
        to_script(pipeline)


@pytest.mark.parametrize("algorithm, libraries", [
    ("ridge", "pandas and scikit-learn"),
    ("gradient_boosting", "pandas, scikit-learn and XGBoost"),
    ("lightgbm", "pandas, scikit-learn and LightGBM"),
])
def test_the_header_names_the_libraries_the_code_imports(algorithm, libraries):
    pipeline = make_pipeline([("split", {})] + PREP + [("model", {"algorithm": algorithm}), ("validate", {"method": "holdout"})], "regression")
    assert f"It uses {libraries} only." in to_script(pipeline)
    assert f"It uses {libraries} only." in json.loads(to_notebook(pipeline))["cells"][0]["source"][2]
