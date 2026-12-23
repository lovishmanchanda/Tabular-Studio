import json
import pickle
from pathlib import Path

import numpy as np
import pytest
from helpers import HOUSING_COLUMNS, make_pipeline
from tabular_studio_nodes import run_pipeline
from tabular_studio_nodes.apply import prepare_new

TEMPLATES = json.loads((Path(__file__).resolve().parents[3] / "packages/registry/data/code-templates.json").read_text())
CLASSIFY = [dict(c, role="exclude" if c["name"] == "price" else "target" if c["name"] == "expensive" else c["role"]) for c in HOUSING_COLUMNS]
SPLIT = ("split", {"strategy": "stratified"})
READY = [("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("scale", {})]


def code_step(code, mode="each", placement="end"):
    return ("custom_code", {"code": code, "mode": mode, "placement": placement})


def run(housing, *steps, classification=True):
    pipeline = make_pipeline(list(steps), task="classification" if classification else "regression", columns=CLASSIFY if classification else None)
    result = run_pipeline(pipeline, housing)
    return result.outputs[f"n{len(steps)}"].parts, result


def sizes(parts):
    return {name: len(frame) for name, frame in parts.items()}


def test_every_template_runs_as_it_is_and_does_what_it_says(housing):
    for t in TEMPLATES:
        classification = "classification" in t["tasks"] and t["id"] in ("smote", "oversample")
        steps = [SPLIT, *READY, code_step(t["code"], t["mode"], t["placement"])] if t["placement"] == "end" else [SPLIT, code_step(t["code"], t["mode"], t["placement"]), *READY]
        before, _ = run(housing, SPLIT, *READY, classification=classification)
        parts, _ = run(housing, *steps, classification=classification)
        if t["mode"] == "train":
            assert sizes(parts)["validation"] == sizes(before)["validation"] and sizes(parts)["test"] == sizes(before)["test"], t["id"]
        else:
            assert sizes(parts) == sizes(before), t["id"]


def test_smote_balances_the_training_rows_only(housing):
    smote = next(t for t in TEMPLATES if t["id"] == "smote")
    thin = code_step("def transform(df):\n    return df[(df['expensive'] == 0) | (df.index % 4 == 0)]\n", "train")  # make one class rare
    before, _ = run(housing, SPLIT, *READY, thin)
    assert before["train"]["expensive"].value_counts().nunique() == 2
    parts, _ = run(housing, SPLIT, *READY, thin, code_step(smote["code"], "train"))
    counts = parts["train"]["expensive"].value_counts()
    assert counts.nunique() == 1 and len(parts["train"]) > len(before["train"])
    assert sizes(parts)["test"] == sizes(before)["test"] and parts["test"].equals(before["test"])  # test rows are untouched
    assert list(parts["train"].columns) == list(before["train"].columns)


def test_each_mode_sees_one_part_at_a_time_so_it_cannot_learn_across_parts(housing):
    seen = "def transform(df):\n    df['n'] = len(df)\n    return df\n"
    parts, _ = run(housing, SPLIT, *READY, code_step(seen))
    assert {int(frame["n"].iloc[0]) for frame in parts.values()} == {len(frame) for frame in parts.values()}
    assert parts["train"]["n"].nunique() == 1 and parts["train"]["n"].iloc[0] == len(parts["train"])


def test_learn_mode_fits_on_the_training_rows_only(housing):
    code = "def fit(train):\n    return {'rows': len(train), 'mean': float(train['area'].mean())}\n\n\ndef transform(df, state):\n    df['seen_rows'] = state['rows']\n    df['offset'] = df['area'] - state['mean']\n    return df\n"
    parts, result = run(housing, SPLIT, *READY, code_step(code, "learn"))
    train = parts["train"]
    assert (train["seen_rows"] == len(train)).all() and (parts["test"]["seen_rows"] == len(train)).all()
    assert abs(train["offset"].mean()) < 1e-9 and abs(parts["test"]["offset"].mean()) > 1e-6


def test_the_code_cannot_run_before_the_split(housing):
    from tabular_studio_nodes import LeakageError

    with pytest.raises(LeakageError):
        run_pipeline(make_pipeline([code_step("def transform(df):\n    return df\n")], task="classification", columns=CLASSIFY), housing)


@pytest.mark.parametrize(
    "code,mode,message",
    [
        ("def transform(df):\n    return df.nothing\n", "each", "on line 2.*AttributeError"),
        ("def transform(df)\n    return df\n", "each", "SyntaxError"),
        ("x = 1\n", "each", "a function called transform"),
        ("def transform(df):\n    return 5\n", "each", "must return a table"),
        ("def transform(df):\n    return df.head(3)\n", "each", "changed the number of rows"),
        ("def transform(df):\n    return df.drop(columns=['expensive'])\n", "each", "removed the target column"),
        ("def transform(df):\n    return df.assign(extra=1)\n", "train", "same columns"),
        ("def fit(train):\n    return lambda x: x\n\n\ndef transform(df, state):\n    return df\n", "learn", "can be saved"),
        ("def fit(train):\n    return 1\n", "learn", "a function called transform"),
        ("", "each", "no code yet"),
    ],
)
def test_mistakes_in_the_code_are_explained_in_plain_words(housing, code, mode, message):
    with pytest.raises(ValueError, match=f"E_CUSTOM_CODE.*{message}"):
        run(housing, SPLIT, code_step(code, mode), *READY)


def test_code_that_never_ends_is_stopped_with_a_message_and_the_engine_carries_on(housing):
    import time

    forever = "def transform(df):\n    while True:\n        pass\n"
    began = time.perf_counter()
    with pytest.raises(ValueError, match="E_CUSTOM_CODE.*longer than 1 seconds.*loop that never ends"):
        run(housing, SPLIT, *READY, ("custom_code", {"code": forever, "mode": "each", "placement": "end", "timeLimitSeconds": 1}))
    assert time.perf_counter() - began < 10
    parts, _ = run(housing, SPLIT, *READY, code_step("def transform(df):\n    return df\n"))  # the next run is not affected
    assert len(parts["train"]) > 0


def test_a_slow_but_finite_loop_inside_the_limit_is_left_alone(housing):
    quick = "def transform(df):\n    total = 0\n    for i in range(200000):\n        total += i\n    df['t'] = total\n    return df\n"
    parts, _ = run(housing, SPLIT, *READY, ("custom_code", {"code": quick, "mode": "each", "placement": "end", "timeLimitSeconds": 30}))
    assert (parts["train"]["t"] == sum(range(200000))).all()


def test_the_code_can_use_pandas_numpy_the_target_and_the_seed_without_importing_them(housing):
    code = "def transform(df):\n    df['t'] = TARGET == 'expensive'\n    df['r'] = np.random.default_rng(SEED).random(len(df)) * 0 + pd.Series(1, index=df.index)\n    return df\n"
    parts, _ = run(housing, SPLIT, *READY, code_step(code))
    assert parts["train"]["t"].all() and (parts["train"]["r"] == 1).all()


def test_what_the_code_learned_is_saved_with_the_model_and_applied_to_new_rows(housing):
    code = "def fit(train):\n    return float(train['area'].median())\n\n\ndef transform(df, state):\n    df['big'] = (df['area'] > state).astype('int8')\n    return df\n"
    steps = [SPLIT, *READY[:2], code_step(code, "learn", "end"), READY[2]]
    pipeline = make_pipeline(steps, task="classification", columns=CLASSIFY)
    result = run_pipeline(pipeline, housing)
    fitted = pickle.loads(pickle.dumps(result.ctx.fitted))  # the compiled functions are not saved: they are rebuilt from the code
    new = housing.drop(columns=["price", "expensive"]).head(5)
    prepared = prepare_new(pipeline, fitted, new)
    assert "big" in prepared.columns and len(prepared) == 5
    first = [n for n in pipeline["nodes"] if n["type"] == "custom_code"][0]["id"]
    assert fitted[first].state == pytest.approx(float(result.outputs["n1"].parts["train"]["area"].median()))


def test_rows_added_in_train_mode_are_not_added_to_new_rows(housing):
    code = "def transform(df):\n    return pd.concat([df, df])\n"
    pipeline = make_pipeline([SPLIT, *READY, code_step(code, "train")], task="classification", columns=CLASSIFY)
    result = run_pipeline(pipeline, housing)
    new = housing.drop(columns=["price", "expensive"]).head(4)
    assert len(prepare_new(pipeline, result.ctx.fitted, new)) == 4


# --- the table preview ------------------------------------------------------------------------
def look(housing, steps, node, part="train", classification=True):
    from tabular_studio_nodes import session

    pipeline = make_pipeline(list(steps), task="classification" if classification else "regression", columns=CLASSIFY if classification else None)
    session.reset()
    session.open_file(housing.to_csv(index=False).encode())
    try:
        return json.loads(session.table_after(json.dumps(pipeline), "{}", node, part, 5))
    finally:
        session.reset()


def test_the_preview_shows_new_and_changed_columns_and_how_many_rows(housing):
    steps = [SPLIT, ("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("scale", {})]
    view = look(housing, steps, "n3")  # the table after turning city into numbers
    status = {c["name"]: c["status"] for c in view["columns"]}
    assert status["city=Leeds"] == "new" and "city" in view["removedColumns"] and len(view["rows"]) == 5
    assert view["partRows"]["train"] > view["partRows"]["validation"] > 0 and "test" not in view["partRows"]
    scaled = look(housing, steps, "n4")
    assert {c["name"]: c["status"] for c in scaled["columns"]}["area"] == "changed"


def test_the_preview_never_shows_the_test_rows(housing):
    steps = [SPLIT, ("impute", {"columns": ["age"]})]
    with pytest.raises(ValueError, match="test rows stay hidden"):
        look(housing, steps, "n2", part="test")
    assert look(housing, steps, "n2", part="validation")["part"] == "validation"


def test_the_preview_before_the_split_shows_the_whole_table(housing):
    view = look(housing, [("drop_duplicates", {}), SPLIT], "n1")
    assert view["part"] == "all" and view["partRows"] == {"all": len(housing)}


def test_the_preview_shows_the_rows_a_code_step_added(housing):
    double = code_step("def transform(df):\n    return pd.concat([df, df])\n", "train")
    view = look(housing, [SPLIT, *READY, double], "n5")
    assert view["partRows"]["train"] == 2 * view["previousRows"]


def test_several_rounds_checking_is_refused_when_the_code_adds_training_rows(housing):
    """Oversampling before the folds are cut puts copies of validation rows into the training rounds, which inflated a score from 0.70 to 0.82."""
    add_rows = "def transform(df):\n    return pd.concat([df, df.head(200)], ignore_index=True)\n"
    keep_rows = "def transform(df):\n    return df.head(len(df) - 5)\n"
    model = [("model", {"algorithm": "logistic_regression"})]
    kfold = ("validate", {"method": "stratified_kfold", "k": 3})
    for validate in (kfold, ("validate", {"method": "kfold", "k": 3})):
        pipeline = make_pipeline([SPLIT, *READY, code_step(add_rows, "train"), *model, validate], task="classification", columns=CLASSIFY)
        with pytest.raises(ValueError, match="cannot be used while your own code adds rows"):
            run_pipeline(pipeline, housing)
    # one validation set is fine: the validation rows are never touched by a training-only step
    holdout = make_pipeline([SPLIT, *READY, code_step(add_rows, "train"), *model, ("validate", {"method": "holdout"})], task="classification", columns=CLASSIFY)
    assert run_pipeline(holdout, housing).ctx.results
    # a training-only step that only removes rows adds nothing to leak
    trimmed = make_pipeline([SPLIT, *READY, code_step(keep_rows, "train"), *model, kfold], task="classification", columns=CLASSIFY)
    assert run_pipeline(trimmed, housing).ctx.results
