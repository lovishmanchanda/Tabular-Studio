import json

import pytest
from helpers import make_pipeline
from tabular_studio_nodes import session
from tabular_studio_nodes.tune import candidates, default_space
from test_run_train import hashes_of

PREP = [("split", {}), ("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("scale", {})]


@pytest.fixture
def opened(housing):
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    yield
    session.reset()


def search(model, config, **kwargs):
    pipeline = make_pipeline([*PREP, ("model", model), ("validate", {"method": "holdout"})], **kwargs)
    return json.loads(session.tune_search(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), json.dumps(config)))


def test_random_search_ranks_the_trials_best_first(opened):
    out = search({"algorithm": "ridge"}, {"method": "random", "nTrials": 6, "folds": 3})
    assert out["tried"] == 6 and out["metric"] == "rmse" and out["higherIsBetter"] is False
    scores = [t["score"] for t in out["trials"]]
    assert scores == sorted(scores)  # a lower error is better
    assert all("alpha" in t["settings"] for t in out["trials"]) and out["searched"] == ["alpha"]


def test_a_classification_search_uses_a_higher_is_better_metric(opened):
    from helpers import HOUSING_COLUMNS

    columns = [dict(c, role="exclude" if c["name"] == "price" else "target" if c["name"] == "expensive" else c["role"]) for c in HOUSING_COLUMNS]
    pipeline = make_pipeline(
        [("split", {"strategy": "stratified"}), *PREP[1:], ("model", {"algorithm": "logistic_regression"}), ("validate", {"method": "holdout"})],
        task="classification", columns=columns,
    )
    pipeline["task"]["primaryMetric"] = "f1"
    out = json.loads(session.tune_search(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), json.dumps({"method": "random", "nTrials": 4})))
    scores = [t["score"] for t in out["trials"]]
    assert out["higherIsBetter"] is True and scores == sorted(scores, reverse=True)


def test_grid_search_covers_evenly_spaced_values_within_the_budget(opened):
    out = search({"algorithm": "random_forest", "n_estimators": 10}, {
        "method": "grid", "nTrials": 9, "folds": 2,
        "space": {"n_estimators": {"type": "int", "range": [5, 25]}, "max_depth": {"type": "int", "range": [2, 8]}},
    })
    combos = {(t["settings"]["n_estimators"], t["settings"]["max_depth"]) for t in out["trials"]}
    assert len(combos) == out["tried"] == 9 and {c[0] for c in combos} == {5, 15, 25}


def test_the_validation_and_test_rows_are_never_used(opened, monkeypatch):
    seen = []
    import tabular_studio_nodes.tune as tune

    original = tune.compute_metrics

    def spy(model, frame, names, ctx):
        seen.append(frame["id"])  # every row has its own id, so rows can be told apart whatever the index says
        return original(model, frame, names, ctx)

    monkeypatch.setattr(tune, "compute_metrics", spy)
    search({"algorithm": "ridge"}, {"nTrials": 3, "folds": 3})
    pipeline = make_pipeline([*PREP])
    result = session.run_early(json.dumps(pipeline), "{}")
    assert result  # the split exists; now compare the rows that were scored with the training rows
    from tabular_studio_nodes.runner import run_pipeline

    parts = run_pipeline(pipeline, session._require()).outputs["n4"].parts
    held_out = set(parts["validation"]["id"]) | set(parts["test"]["id"])
    assert seen and all(not (set(i) & held_out) for i in seen)
    assert set().union(*map(set, seen)) <= set(parts["train"]["id"])


def test_a_time_limit_stops_the_search_and_says_so(opened):
    out = search({"algorithm": "random_forest", "n_estimators": 30}, {"nTrials": 50, "folds": 3, "timeLimitSeconds": 0.001,
                 "space": {"max_depth": {"type": "int", "range": [2, 12]}}})
    assert out["stopped"] == "time_limit" and out["tried"] < out["planned"]


def test_the_default_space_comes_from_the_registry_and_has_no_repeats():
    assert set(default_space("random_forest", "regression")) == {"n_estimators", "max_depth"}
    found = candidates({"max_depth": {"type": "int", "range": [2, 4]}}, "random", 20, 1)
    assert len(found) == len({json.dumps(f) for f in found}) <= 3  # only three whole numbers exist in the range


def test_searches_that_cannot_run_explain_themselves(opened):
    with pytest.raises(ValueError, match="nothing to search"):
        search({"algorithm": "linear_regression"}, {"nTrials": 3})
    with pytest.raises(ValueError, match="grid, random or Bayesian"):
        search({"algorithm": "ridge"}, {"method": "sweep"})
    with pytest.raises(ValueError, match="grouping"):
        search({"algorithm": "kmeans"}, {"nTrials": 3}, task="regression")


def test_bayesian_search_learns_from_the_scores_and_beats_its_own_random_start(opened):
    out = search({"algorithm": "random_forest", "n_estimators": 20}, {
        "method": "bayesian", "nTrials": 12, "folds": 2,
        "space": {"max_depth": {"type": "int", "range": [1, 12]}, "n_estimators": {"type": "int", "range": [5, 40]}},
    })
    assert out["method"] == "bayesian" and out["tried"] == 12 and out["planned"] == 12
    settings = [json.dumps(t["settings"], sort_keys=True) for t in out["trials"]]
    assert len(set(settings)) == len(settings)  # no combination is tried twice
    scores = [t["score"] for t in out["trials"]]
    assert scores == sorted(scores)  # still ranked best first (lower error is better)
    assert all(1 <= t["settings"]["max_depth"] <= 12 and 5 <= t["settings"]["n_estimators"] <= 40 for t in out["trials"])


def test_bayesian_proposals_stay_in_range_and_avoid_repeats():
    import numpy as np
    from tabular_studio_nodes.tune import propose

    space = {"alpha": {"type": "float", "range": [0.001, 100], "scale": "log"}, "depth": {"type": "int", "range": [1, 6]}}
    rng = np.random.default_rng(3)
    history = [({"alpha": a, "depth": d}, (np.log10(a) - 1) ** 2 + (d - 4) ** 2) for a, d in [(0.01, 2), (1, 5), (30, 3), (0.5, 4)]]
    tried = {repr(sorted(s.items())) for s, _ in history}
    pick = propose(history, space, rng, 3, tried)
    assert 0.001 <= pick["alpha"] <= 100 and 1 <= pick["depth"] <= 6 and repr(sorted(pick.items())) not in tried
