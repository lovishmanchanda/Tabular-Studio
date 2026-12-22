import numpy as np
import pandas as pd
import pytest
from helpers import LEARNING_STEPS, make_pipeline
from tabular_studio_nodes import LeakageError, run_pipeline

SPLIT = ("split", {})


def run(housing, *steps, **kwargs):
    result = run_pipeline(make_pipeline(list(steps), **kwargs), housing)
    last = f"n{len(steps)}"
    return result.outputs[last].parts, result


@pytest.mark.parametrize("step", LEARNING_STEPS)
def test_learning_steps_refuse_to_run_before_the_split(housing, step):
    params = {
        "impute": {"columns": ["age"]},
        "handle_outliers": {"columns": ["income"]},
        "encode": {"columns": ["city"]},
        "scale": {},
        "select_features": {},
        "reduce_dimensions": {},
    }[step]
    with pytest.raises(LeakageError):
        run_pipeline(make_pipeline([(step, params)]), housing)


# --- impute -----------------------------------------------------------------------------------
def test_impute_learns_the_median_from_training_rows_only(housing):
    parts, _ = run(housing, SPLIT, ("impute", {"columns": ["age"], "strategy": "median"}))
    raw, _ = run(housing, SPLIT)
    train_median = raw["train"]["age"].median()
    filled = raw["test"]["age"].isna()
    assert (parts["test"].loc[filled, "age"] == train_median).all()
    assert train_median != housing["age"].median()
    assert parts["train"]["age"].notna().all() and parts["test"]["age"].notna().all()


@pytest.mark.parametrize("strategy,extra", [("mean", {}), ("most_frequent", {}), ("constant", {"fillValue": -1}), ("knn", {"knnNeighbors": 3})])
def test_impute_strategies_remove_the_gaps(housing, strategy, extra):
    parts, _ = run(housing, SPLIT, ("impute", {"columns": ["age"], "strategy": strategy, **extra}))
    assert all(p["age"].notna().all() for p in parts.values())


def test_impute_can_add_a_was_missing_column(housing):
    parts, _ = run(housing, SPLIT, ("impute", {"columns": ["age"], "addMissingIndicator": True}))
    assert parts["train"]["age_was_missing"].sum() > 0


def test_mean_needs_numbers(housing):
    with pytest.raises(ValueError, match="needs numbers"):
        run(housing, SPLIT, ("impute", {"columns": ["city"], "strategy": "mean"}))


def test_cannot_touch_the_target_or_excluded_columns(housing):
    with pytest.raises(ValueError, match="target"):
        run(housing, SPLIT, ("impute", {"columns": ["price"]}))
    with pytest.raises(ValueError, match="excluded"):
        run(housing, SPLIT, ("impute", {"columns": ["id"]}))


# --- outliers ---------------------------------------------------------------------------------
def test_outliers_are_clipped_to_limits_learned_on_train(housing):
    parts, result = run(housing, SPLIT, ("handle_outliers", {"columns": ["income"], "action": "clip"}))
    low, high = result.ctx.fitted["n2"].bounds["income"]
    assert parts["test"]["income"].between(low, high).all()
    assert parts["train"]["income"].max() <= high


def test_removing_outliers_only_drops_training_rows(housing):
    raw, _ = run(housing, SPLIT)
    parts, _ = run(housing, SPLIT, ("handle_outliers", {"columns": ["income"], "action": "remove"}))
    assert len(parts["train"]) < len(raw["train"])
    assert len(parts["validation"]) == len(raw["validation"]) and len(parts["test"]) == len(raw["test"])


def test_flagging_adds_a_marker_column(housing):
    parts, _ = run(housing, SPLIT, ("handle_outliers", {"columns": ["income"], "action": "flag"}))
    assert parts["train"]["income_outlier"].sum() > 0


# --- encode -----------------------------------------------------------------------------------
def test_onehot_makes_one_column_per_city(housing):
    parts, _ = run(housing, SPLIT, ("encode", {"columns": ["city"]}))
    cols = [c for c in parts["train"].columns if c.startswith("city=")]
    assert sorted(cols) == ["city=Bath", "city=Hull", "city=Leeds", "city=York"]
    assert "city" not in parts["train"].columns
    assert (parts["train"][cols].sum(axis=1) <= 1).all()


def test_onehot_can_drop_the_first_value(housing):
    parts, _ = run(housing, SPLIT, ("encode", {"columns": ["city"], "dropFirst": True}))
    assert len([c for c in parts["train"].columns if c.startswith("city=")]) == 3


def test_ordinal_frequency_and_binary(housing):
    for method, expected in (("ordinal", ["city"]), ("frequency", ["city"]), ("binary", ["city_b0", "city_b1", "city_b2"])):
        parts, _ = run(housing, SPLIT, ("encode", {"columns": ["city"], "method": method}))
        assert all(c in parts["train"].columns for c in expected), method


def test_rare_values_are_grouped_as_other(housing):
    parts, _ = run(housing, SPLIT, ("encode", {"columns": ["city"], "maxCategories": 2}))
    assert "city=__other__" in parts["train"].columns


def test_unseen_values_are_ignored_or_rejected(housing):
    changed = housing.copy()
    steps = [("split", {"strategy": "random"}), ("encode", {"columns": ["city"]})]
    parts = run_pipeline(make_pipeline(steps), changed).outputs["n2"].parts
    assert len(parts["test"]) > 0
    transformer = run_pipeline(make_pipeline(steps), changed).ctx.fitted["n2"]
    fresh = pd.DataFrame({"city": ["Atlantis"], "price": [1.0]})
    assert transformer.transform(fresh, "test").filter(like="city=").sum(axis=1).iloc[0] == 0
    strict = run_pipeline(make_pipeline([steps[0], ("encode", {"columns": ["city"], "handleUnknown": "error"})]), changed).ctx.fitted["n2"]
    with pytest.raises(ValueError, match="not seen"):
        strict.transform(fresh, "test")


# --- scale ------------------------------------------------------------------------------------
def test_standard_scaling_is_centred_on_the_training_rows(housing):
    parts, _ = run(housing, SPLIT, ("scale", {}))
    assert abs(parts["train"]["area"].mean()) < 1e-9
    assert abs(parts["test"]["area"].mean()) > 1e-6  # test rows use the training statistics
    assert parts["train"]["price"].equals(run(housing, SPLIT)[0]["train"]["price"])  # the target is untouched


@pytest.mark.parametrize("method", ["yeojohnson", "quantile_uniform", "quantile_normal"])
def test_power_and_quantile_scalers_learn_from_training_rows_and_run(housing, method):
    parts, _ = run(housing, SPLIT, ("scale", {"method": method}))
    for name in ("train", "validation", "test"):
        assert np.isfinite(parts[name]["area"]).all()
    if method == "quantile_uniform":
        assert 0 <= parts["train"]["area"].min() and parts["train"]["area"].max() <= 1
    if method == "yeojohnson":
        assert abs(parts["train"]["area"].mean()) < 1e-6  # standardised after the power step


def test_box_cox_explains_itself_when_a_column_has_zeros(housing):
    frame = housing.copy()
    frame.loc[frame.index[:5], "area"] = 0
    with pytest.raises(ValueError, match="Box-Cox needs every value above zero"):
        run(frame, SPLIT, ("scale", {"method": "boxcox", "columns": ["area"]}))
    parts, _ = run(housing, SPLIT, ("scale", {"method": "boxcox", "columns": ["area"]}))
    assert np.isfinite(parts["train"]["area"]).all()


def test_iterative_imputer_fills_from_the_other_columns_and_refuses_text(housing):
    parts, _ = run(housing, SPLIT, ("impute", {"columns": ["age", "income", "rooms", "area"], "strategy": "iterative"}))
    assert parts["train"][["age", "income"]].notna().all().all() and parts["test"]["age"].notna().all()
    with pytest.raises(ValueError, match="needs numbers"):
        run(housing, SPLIT, ("impute", {"columns": ["city"], "strategy": "iterative"}))


def test_hashing_makes_a_fixed_number_of_columns_and_accepts_unseen_values(housing):
    parts, _ = run(housing, SPLIT, ("encode", {"columns": ["city"], "method": "hashing", "hashBuckets": 4}))
    names = [f"city_h{i}" for i in range(4)]
    assert "city" not in parts["test"].columns and all(n in parts["test"].columns for n in names)
    assert (parts["train"][names].sum(axis=1) == 1).all()  # one value, one bucket


def test_target_encoding_never_gives_a_training_row_its_own_answer(housing):
    """With cross-fitting, a training row's encoding comes from other folds, so it differs from the encoding of the same value on new rows."""
    parts, result = run(housing, SPLIT, ("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"], "method": "target", "cv": 5}))
    train, test = parts["train"], parts["test"]
    assert "city" in train.columns and train["city"].dtype == "float64" and test["city"].notna().all()
    encoder = result.ctx.fitted["n3"]
    same_value_on_new_rows = encoder.target_encoder.transform(train[[]].assign(city=_cities_of(housing, train))[["city"]])
    assert not np.allclose(train["city"].to_numpy(), same_value_on_new_rows[:, 0])  # cross-fitted values differ from full-fit ones


def _cities_of(housing, train):
    return housing.set_index("id").loc[train["id"], "city"].to_numpy()


def test_target_encoding_needs_a_target_without_gaps(housing):
    frame = housing.copy()
    frame.loc[frame.index[:3], "price"] = np.nan
    with pytest.raises(ValueError, match="target with no empty cells"):
        run(frame, SPLIT, ("encode", {"columns": ["city"], "method": "target"}))


def test_isolation_forest_removes_unusual_training_rows_only_and_refuses_to_clip(housing):
    steps = (SPLIT, ("impute", {"columns": ["age", "income", "rooms", "area"]}))
    before, _ = run(housing, *steps)
    parts, _ = run(housing, *steps, ("handle_outliers", {"columns": ["income", "rooms", "area"], "method": "isolation_forest", "contamination": 0.1, "action": "remove"}))
    assert len(parts["train"]) < len(before["train"]) and len(parts["test"]) == len(before["test"]) and len(parts["validation"]) == len(before["validation"])
    flagged, _ = run(housing, *steps, ("handle_outliers", {"columns": ["income", "rooms", "area"], "method": "isolation_forest", "action": "flag"}))
    assert set(flagged["train"]["unusual_row"].unique()) <= {0, 1} and flagged["train"]["unusual_row"].sum() > 0
    with pytest.raises(ValueError, match="flag or remove"):
        run(housing, *steps, ("handle_outliers", {"columns": ["income"], "method": "isolation_forest", "action": "clip"}))
    with pytest.raises(ValueError, match="no empty cells"):
        run(housing, SPLIT, ("handle_outliers", {"columns": ["age"], "method": "isolation_forest", "action": "flag"}))


def test_local_outlier_factor_flags_and_removes_training_rows_like_the_isolation_forest(housing):
    steps = (SPLIT, ("impute", {"columns": ["age", "income", "rooms", "area"]}))
    before, _ = run(housing, *steps)
    base = {"columns": ["income", "rooms", "area"], "method": "local_outlier_factor", "contamination": 0.1, "neighbors": 15}
    removed, _ = run(housing, *steps, ("handle_outliers", {**base, "action": "remove"}))
    assert len(removed["train"]) < len(before["train"]) and len(removed["test"]) == len(before["test"])
    flagged, _ = run(housing, *steps, ("handle_outliers", {**base, "action": "flag"}))
    assert flagged["train"]["unusual_row"].sum() > 0 and set(flagged["test"]["unusual_row"].unique()) <= {0, 1}
    with pytest.raises(ValueError, match="flag or remove"):
        run(housing, *steps, ("handle_outliers", {**base, "action": "clip"}))


def test_lag_and_rolling_use_only_rows_above(housing):
    parts, _ = run(housing, SPLIT, ("derive_feature", {"kind": "lag", "newName": "area_before", "sourceColumns": ["area"], "periods": 1}),
                   ("derive_feature", {"kind": "rolling_mean", "newName": "area_avg", "sourceColumns": ["area"], "window": 3}))
    frame = parts["train"]
    assert np.isnan(frame["area_before"].iloc[0]) and frame["area_before"].iloc[5] == frame["area"].iloc[4]
    assert frame["area_avg"].iloc[3] == pytest.approx(frame["area"].iloc[0:3].mean())  # the current row is not in its own average


def test_tfidf_keeps_the_most_common_words_of_the_training_rows(housing):
    frame = housing.copy()
    frame["note"] = ["quiet street near park" if i % 2 else "busy road near station" for i in range(len(frame))]
    from helpers import HOUSING_COLUMNS

    columns = [*HOUSING_COLUMNS, {"name": "note", "dtype": "string", "role": "feature"}]
    result = run_pipeline(make_pipeline([SPLIT, ("encode", {"columns": ["note"], "method": "tfidf", "tfidfFeatures": 6})], columns=columns), frame)
    train = result.outputs["n2"].parts["train"]
    words = [c for c in train.columns if c.startswith("note_tfidf_")]
    assert 0 < len(words) <= 6 and "note" not in train.columns and (train[words] >= 0).all().all()
    assert "note_tfidf_near" in words


def test_cyclical_makes_a_sine_and_a_cosine(housing):
    parts, _ = run(housing, ("derive_feature", {"kind": "cyclical", "newName": "age_c", "sourceColumns": ["age"], "period": 100}), SPLIT)
    frame = parts["train"].dropna(subset=["age"])
    assert np.allclose(frame["age_c_sin"] ** 2 + frame["age_c_cos"] ** 2, 1.0)
    assert parts["train"].loc[parts["train"]["age"].isna(), "age_c_sin"].isna().all()  # a missing age stays missing


@pytest.mark.parametrize("method", ["mutual_info", "rfe"])
def test_new_selectors_keep_k_columns(housing, method):
    steps = (SPLIT, ("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}))
    before, _ = run(housing, *steps)
    parts, result = run(housing, *steps, ("select_features", {"method": method, "k": 3}))
    considered = result.ctx.feature_columns(before["train"], numeric_only=True)
    kept = [c for c in considered if c in parts["train"].columns]
    assert len(kept) == 3 and len(parts["train"].columns) == len(before["train"].columns) - (len(considered) - 3)


@pytest.mark.parametrize("method", ["minmax", "robust", "maxabs"])
def test_other_scalers_run(housing, method):
    parts, _ = run(housing, SPLIT, ("scale", {"method": method}))
    assert np.isfinite(parts["train"]["area"]).all()


def test_minmax_uses_the_chosen_range(housing):
    parts, _ = run(housing, SPLIT, ("scale", {"method": "minmax", "featureRange": [0, 10]}))
    assert parts["train"]["area"].min() == pytest.approx(0) and parts["train"]["area"].max() == pytest.approx(10)


# --- derive -----------------------------------------------------------------------------------
def test_derive_ratio_date_part_log_polynomial(housing):
    cols = {"id", "area", "rooms", "age", "income", "city", "price", "expensive", "moved_in"}
    parts, _ = run(
        housing,
        ("derive_feature", {"newName": "area_per_room", "kind": "ratio", "sourceColumns": ["area", "rooms"]}),
        ("derive_feature", {"newName": "year", "kind": "date_part", "sourceColumns": ["moved_in"], "datePart": "year"}),
        ("derive_feature", {"newName": "log_income", "kind": "log", "sourceColumns": ["income"]}),
        ("derive_feature", {"newName": "area2", "kind": "polynomial", "sourceColumns": ["area"], "degree": 2}),
    )
    frame = parts["all"]
    assert {"area_per_room", "year", "log_income", "area2"} <= set(frame.columns) - cols
    assert frame["year"].between(2015, 2021).all()
    assert frame["area2"].iloc[0] == pytest.approx(housing["area"].iloc[0] ** 2)


def test_binning_needs_the_split_first(housing):
    step = ("derive_feature", {"newName": "area_bin", "kind": "bin", "sourceColumns": ["area"], "bins": 4})
    with pytest.raises(LeakageError):
        run(housing, step)
    parts, _ = run(housing, SPLIT, step)
    assert set(parts["train"]["area_bin"].dropna().unique()) <= {0.0, 1.0, 2.0, 3.0}


# --- select and reduce ------------------------------------------------------------------------
def test_variance_selection_drops_constant_columns(housing):
    flat = housing.assign(flat=1.0)
    columns = [*make_pipeline([])["dataset"]["columns"], {"name": "flat", "dtype": "float", "role": "feature"}]
    result = run_pipeline(make_pipeline([SPLIT, ("select_features", {"method": "variance"})], columns=columns), flat)
    assert "flat" not in result.outputs["n2"].parts["train"].columns


def test_correlation_selection_drops_one_of_a_pair(housing):
    twin = housing.assign(area_twin=housing["area"] * 2)
    columns = [*make_pipeline([])["dataset"]["columns"], {"name": "area_twin", "dtype": "float", "role": "feature"}]
    result = run_pipeline(make_pipeline([SPLIT, ("select_features", {"method": "correlation"})], columns=columns), twin)
    cols = set(result.outputs["n2"].parts["train"].columns)
    assert ("area" in cols) != ("area_twin" in cols)


def test_kbest_keeps_k_numeric_features(housing):
    filled = ("impute", {"columns": ["age"]})
    parts, _ = run(housing, SPLIT, filled, ("select_features", {"method": "kbest", "k": 2}))
    kept = [c for c in parts["train"].columns if c in {"area", "rooms", "age", "income"}]
    assert len(kept) == 2


def test_pca_replaces_numeric_features_with_components(housing):
    steps = [SPLIT, ("impute", {"columns": ["age"]}), ("reduce_dimensions", {"n_components": 2})]
    parts = run_pipeline(make_pipeline(steps), housing).outputs["n3"].parts
    assert {"pc1", "pc2"} <= set(parts["train"].columns) and "area" not in parts["train"].columns
    assert "price" in parts["train"].columns


# --- load, drop, filter -----------------------------------------------------------------------
def test_drop_filter_and_dedupe(housing):
    doubled = pd.concat([housing, housing.head(10)], ignore_index=True)
    parts, _ = run(doubled, ("drop_duplicates", {"subset": ["id"]}), ("filter_rows", {"column": "area", "operator": ">", "value": 90}), ("drop_columns", {"columns": ["moved_in"]}))
    frame = parts["all"]
    assert frame["id"].is_unique and (frame["area"] > 90).all() and "moved_in" not in frame.columns


def test_a_column_that_is_mostly_one_value_is_not_squashed_by_its_own_fences():
    """A money column that is zero for 9 rows in 10 has equal quartiles; clipping to them made every value zero."""
    from tabular_studio_nodes.steps_prepare import OutlierBounds

    rng = np.random.default_rng(0)
    gain = np.where(rng.random(1000) < 0.9, 0, rng.integers(1000, 20000, 1000)).astype(float)
    frame = pd.DataFrame({"gain": gain, "age": rng.normal(40, 10, 1000)})
    for method, extra in (("iqr", {"threshold": 1.5}), ("zscore", {"threshold": 3}), ("percentile", {"lowerPercentile": 1, "upperPercentile": 99})):
        step = OutlierBounds({"columns": ["gain", "age"], "method": method, "action": "clip", **extra}).fit(frame)
        out = step.transform(frame, "train")
        if method == "percentile":
            assert out["gain"].nunique() > 1  # its 1st to 99th percentile range is real, so it is used
        elif method == "iqr":
            assert "gain" in step.skipped and "gain" not in step.bounds
            assert (out["gain"] == frame["gain"]).all()  # left exactly as it was
        assert "age" in step.bounds  # the other column is still handled
    flagged = OutlierBounds({"columns": ["gain"], "method": "iqr", "action": "flag", "threshold": 1.5}).fit(frame).transform(frame, "train")
    assert "gain_outlier" not in flagged.columns  # not every nonzero row is called an outlier
    removed = OutlierBounds({"columns": ["gain"], "method": "iqr", "action": "remove", "threshold": 1.5}).fit(frame).transform(frame, "train")
    assert len(removed) == len(frame)
