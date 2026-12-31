"""Steps that clean and transform data. Those that learn from data are fitted on the training
rows only, and refuse to run before the split."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from .context import Ctx, Data
from .dates import read_dates

# scikit-learn is imported inside the steps that use it, so that opening a file and running the
# early steps does not have to load it.

OTHER = "__other__"


def _numeric(frame: pd.DataFrame, name: str) -> bool:
    return pd.api.types.is_numeric_dtype(frame[name])


def _check_columns(frame: pd.DataFrame, names: list[str], ctx: Ctx, step: str) -> None:
    missing = [n for n in names if n not in frame.columns]
    if missing:
        raise KeyError(f"{step}: no such column {', '.join(repr(m) for m in missing)}")
    protected = [n for n in names if n in ctx.special()]
    if protected:
        raise ValueError(f"{step}: {', '.join(repr(p) for p in protected)} is the target, a reference or an excluded column")


# --- impute ---------------------------------------------------------------------------------
class Imputer:
    def __init__(self, p: dict[str, Any]):
        self.p = p
        self.fill: dict[str, Any] = {}
        self.knn: Any = None  # a KNNImputer or an IterativeImputer: both fill several columns at once

    def fit(self, train: pd.DataFrame) -> "Imputer":
        strategy, columns = self.p["strategy"], self.p["columns"]
        if strategy in ("mean", "median", "knn", "iterative"):
            bad = [c for c in columns if not _numeric(train, c)]
            if bad:
                raise ValueError(f"impute: '{strategy}' needs numbers, but {bad} are not numeric")
        if strategy == "knn":
            from sklearn.impute import KNNImputer

            self.knn = KNNImputer(n_neighbors=self.p["knnNeighbors"]).fit(train[columns])
            return self
        if strategy == "iterative":
            from sklearn.experimental import enable_iterative_imputer  # noqa: F401
            from sklearn.impute import IterativeImputer

            self.knn = IterativeImputer(max_iter=10, random_state=0).fit(train[columns])
            return self
        for c in columns:
            series = train[c]
            if strategy == "constant":
                self.fill[c] = self.p["fillValue"]
                continue
            if series.notna().sum() == 0:
                raise ValueError(f"impute: '{c}' has no values in the training rows to learn from")
            self.fill[c] = (
                series.mean() if strategy == "mean"
                else series.median() if strategy == "median"
                else series.mode(dropna=True).iloc[0]
            )
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        out = frame.copy()
        columns = self.p["columns"]
        if self.p["addMissingIndicator"]:
            for c in columns:
                out[f"{c}_was_missing"] = out[c].isna().astype("int8")
        if self.knn is not None:
            out[columns] = self.knn.transform(out[columns])
        else:
            for c in columns:
                out[c] = out[c].fillna(self.fill[c])
        return out


# --- outliers -------------------------------------------------------------------------------
class OutlierBounds:
    def __init__(self, p: dict[str, Any]):
        self.p = p
        self.bounds: dict[str, tuple[float, float]] = {}
        #: columns left alone because their usual range is a single value (see fit)
        self.skipped: dict[str, str] = {}
        self.forest: Any = None

    def fit(self, train: pd.DataFrame) -> "OutlierBounds":
        method, t = self.p["method"], self.p.get("threshold")
        if method in ("isolation_forest", "local_outlier_factor"):
            name = "the isolation forest" if method == "isolation_forest" else "the local outlier factor"
            if self.p["action"] == "clip":
                raise ValueError(f"handle_outliers: {name} judges rows, not ranges, so it can flag or remove rows but not clip them")
            columns = self.p["columns"]
            if train[columns].isna().any().any():
                raise ValueError(f"handle_outliers: {name} needs no empty cells. Fill the missing values first")
            if method == "isolation_forest":
                from sklearn.ensemble import IsolationForest

                self.forest = IsolationForest(contamination=self.p["contamination"], random_state=0).fit(train[columns])
            else:
                from sklearn.neighbors import LocalOutlierFactor

                neighbors = max(2, min(int(self.p["neighbors"]), len(train) - 1))
                self.forest = LocalOutlierFactor(n_neighbors=neighbors, contamination=self.p["contamination"], novelty=True).fit(train[columns])
            return self
        for c in self.p["columns"]:
            s = train[c].dropna()
            if method == "iqr":
                q1, q3 = s.quantile(0.25), s.quantile(0.75)
                spread = q3 - q1
                self.bounds[c] = (q1 - t * spread, q3 + t * spread)
            elif method == "zscore":
                self.bounds[c] = (s.mean() - t * s.std(), s.mean() + t * s.std())
            else:
                self.bounds[c] = (s.quantile(self.p["lowerPercentile"] / 100), s.quantile(self.p["upperPercentile"] / 100))
            low, high = self.bounds[c]
            if not (high > low):
                # More than half the values are the same (a column that is mostly zero, say), so the
                # usual range is one value. Clipping to it would turn the whole column into that value,
                # and flagging or removing would treat every other value as an outlier.
                del self.bounds[c]
                self.skipped[c] = "more than half of its values are the same, so its usual range is a single value"
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        out = frame.copy()
        if self.forest is not None:
            unusual = pd.Series(self.forest.predict(out[self.p["columns"]]) == -1, index=out.index)
            if self.p["action"] == "flag":
                out["unusual_row"] = unusual.astype("int8")
            elif part == "train":  # remove: only from the training rows, never from validation or test
                out = out[~unusual].reset_index(drop=True)
            return out
        outside = pd.DataFrame({c: (out[c] < lo) | (out[c] > hi) for c, (lo, hi) in self.bounds.items()}, index=out.index)
        action = self.p["action"]
        if action == "clip":
            for c, (lo, hi) in self.bounds.items():
                out[c] = out[c].clip(lo, hi)
        elif action == "flag":
            for c in self.bounds:
                out[f"{c}_outlier"] = outside[c].astype("int8")
        elif part == "train":  # remove: only from the training rows, never from validation or test
            out = out[~outside.any(axis=1)].reset_index(drop=True)
        return out


# --- encode ---------------------------------------------------------------------------------
class Encoder:
    def __init__(self, p: dict[str, Any], target: str | None = None, seed: int = 0):
        self.p = p
        self.target, self.seed = target, seed
        self.vectorizers: dict[str, Any] = {}
        self.target_encoder: Any = None
        self.train_encoded: np.ndarray | None = None
        self.kept: dict[str, list[Any]] = {}
        self.has_other: dict[str, bool] = {}
        self.freq: dict[str, dict[Any, float]] = {}

    def _fit_target(self, train: pd.DataFrame) -> None:
        """Target encoding. Each training row is encoded from the other folds (cross-fitting), so its own
        answer never reaches its own encoding; new rows use what the whole training part gives."""
        from sklearn.preprocessing import TargetEncoder

        if self.target is None or self.target not in train.columns:
            raise ValueError("encode: target encoding needs a target column")
        y = train[self.target]
        if y.isna().any():
            raise ValueError("encode: target encoding needs a target with no empty cells. Remove the rows with no target first")
        columns = self.p["columns"]
        smooth = "auto" if self.p["smooth"] is None else float(self.p["smooth"])
        self.target_encoder = TargetEncoder(smooth=smooth, cv=self.p["cv"], shuffle=True, random_state=self.seed)
        self.train_encoded = self.target_encoder.fit_transform(train[columns], y)

    def _target_columns(self, values: np.ndarray) -> dict[str, np.ndarray]:
        names = [str(n) for n in self.target_encoder.get_feature_names_out()]
        if len(names) == len(self.p["columns"]):
            names = list(self.p["columns"])  # a number or two classes: one column each, same name
        return {n: values[:, i].astype("float64") for i, n in enumerate(names)}

    def fit(self, train: pd.DataFrame) -> "Encoder":
        if self.p["method"] == "target":
            self._fit_target(train)
            return self
        if self.p["method"] == "tfidf":
            from sklearn.feature_extraction.text import TfidfVectorizer

            for c in self.p["columns"]:
                self.vectorizers[c] = TfidfVectorizer(max_features=self.p["tfidfFeatures"], ngram_range=(1, 2)).fit(train[c].fillna("").astype(str))
            return self
        limit = self.p["maxCategories"]
        for c in self.p["columns"]:
            counts = train[c].value_counts(dropna=True)
            keep = list(counts.index[:limit]) if limit else list(counts.index)
            self.kept[c] = sorted(keep, key=str)
            self.has_other[c] = len(keep) < len(counts)
            self.freq[c] = (counts / counts.sum()).to_dict()
        return self

    def _mapped(self, series: pd.Series, c: str) -> pd.Series:
        known = set(self.kept[c])
        if self.p["handleUnknown"] == "error":
            unseen = set(series.dropna().unique()) - set(self.freq[c])
            if unseen:
                raise ValueError(f"encode: '{c}' has values not seen in the training rows: {sorted(map(str, unseen))[:5]}")
        return series.map(lambda v: v if pd.isna(v) or v in known else OTHER)

    def _hashed(self, frame: pd.DataFrame, c: str) -> pd.DataFrame:
        """Hashes each value into a fixed number of columns. Nothing is learned, so unseen values just work."""
        from sklearn.feature_extraction import FeatureHasher

        buckets = self.p["hashBuckets"]
        hashed = FeatureHasher(n_features=buckets, input_type="string", alternate_sign=False).transform(
            [[str(v)] for v in frame[c]]
        ).toarray()
        new = {f"{c}_h{i}": hashed[:, i].astype("float64") for i in range(buckets)}
        return frame.drop(columns=[c]).assign(**new)

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        out = frame.copy()
        method = self.p["method"]
        if method == "tfidf":
            for c in self.p["columns"]:
                vectorizer = self.vectorizers[c]
                matrix = vectorizer.transform(out[c].fillna("").astype(str)).toarray()
                words = {f"{c}_tfidf_{w}": matrix[:, i].astype("float64") for i, w in enumerate(vectorizer.get_feature_names_out())}
                out = out.drop(columns=[c]).assign(**words)
            return out
        if method == "target":
            if part == "train":
                if self.train_encoded is None or len(frame) != len(self.train_encoded):
                    raise ValueError("encode: the training rows changed after target encoding learned from them")
                values = self.train_encoded
            else:
                values = self.target_encoder.transform(frame[self.p["columns"]])
            return out.drop(columns=self.p["columns"]).assign(**self._target_columns(values))
        for c in self.p["columns"]:
            if method == "hashing":
                out = self._hashed(out, c)
                continue
            mapped = self._mapped(out[c], c)
            cats = self.kept[c] + ([OTHER] if self.has_other[c] else [])
            new: dict[str, pd.Series] = {}
            if method == "onehot":
                for cat in cats[1:] if self.p["dropFirst"] else cats:
                    new[f"{c}={cat}"] = (mapped == cat).astype("float32")
            elif method == "ordinal":
                order = (self.p["ordinalOrder"] or {}).get(c) or [str(x) for x in cats]
                position = {str(v): i for i, v in enumerate(order)}
                new[c] = mapped.map(lambda v: position.get(str(v), -1)).astype("int64")
            elif method == "frequency":
                new[c] = mapped.map(lambda v: self.freq[c].get(v, 0.0)).astype("float64")
            else:  # binary
                position = {str(v): i + 1 for i, v in enumerate(cats)}
                codes = mapped.map(lambda v: position.get(str(v), 0)).astype("int64")
                for bit in range(max(1, math.ceil(math.log2(len(cats) + 1)))):
                    new[f"{c}_b{bit}"] = pd.Series((codes.to_numpy() >> bit) & 1, index=codes.index).astype("int8")
            out = out.drop(columns=[c]).assign(**new)
        return out


# --- scale ----------------------------------------------------------------------------------
class Scaler:
    def __init__(self, p: dict[str, Any], columns: list[str]):
        from sklearn.preprocessing import (
            MaxAbsScaler, MinMaxScaler, PowerTransformer, QuantileTransformer, RobustScaler, StandardScaler,
        )

        self.p, self.columns = p, columns
        method = p["method"]
        self.scaler = (
            StandardScaler() if method == "standard"
            else MinMaxScaler(feature_range=tuple(p["featureRange"])) if method == "minmax"
            else RobustScaler() if method == "robust"
            else PowerTransformer(method="yeo-johnson") if method == "yeojohnson"
            else PowerTransformer(method="box-cox") if method == "boxcox"
            else QuantileTransformer(output_distribution="uniform", random_state=0) if method == "quantile_uniform"
            else QuantileTransformer(output_distribution="normal", random_state=0) if method == "quantile_normal"
            else MaxAbsScaler()
        )

    def fit(self, train: pd.DataFrame) -> "Scaler":
        if self.p["method"] == "boxcox":
            bad = [c for c in self.columns if (train[c].dropna() <= 0).any()]
            if bad:
                raise ValueError(f"scale: Box-Cox needs every value above zero, but {bad} have zeros or negatives. Use Yeo-Johnson instead")
        if self.p["method"].startswith("quantile"):  # never ask for more quantiles than there are rows
            self.scaler.set_params(n_quantiles=max(1, min(1000, len(train))))
        self.scaler.fit(train[self.columns])
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        out = frame.copy()
        out[self.columns] = self.scaler.transform(out[self.columns]).astype("float64")
        return out


# --- feature selection and reduction ---------------------------------------------------------
class _Picklable:
    """Fitted steps are cached with their results. The run context holds callbacks, so it stays out."""

    def __getstate__(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if k != "ctx"}


class Selector(_Picklable):
    def __init__(self, p: dict[str, Any], ctx: Ctx):
        self.p, self.ctx = p, ctx
        self.drop: list[str] = []

    def fit(self, train: pd.DataFrame) -> "Selector":
        from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
        from sklearn.feature_selection import (
            RFE, SelectKBest, f_classif, f_regression, mutual_info_classif, mutual_info_regression,
        )

        cols = self.ctx.feature_columns(train, numeric_only=True)
        method = self.p["method"]
        if method == "variance":
            variance = train[cols].var(ddof=0)
            self.drop = [c for c in cols if variance[c] <= self.p["varianceThreshold"]]
        elif method == "correlation":
            corr = train[cols].corr().abs()
            self.drop = [c for j, c in enumerate(cols) if (corr.iloc[:j, j] > self.p["correlationThreshold"]).any()]
        else:
            if self.ctx.target is None:
                raise ValueError("select_features: this method needs a target column")
            x = train[cols].fillna(train[cols].median())
            y = train[self.ctx.target]
            classification = self.ctx.task == "classification"
            if method in ("kbest", "mutual_info"):
                if method == "kbest":
                    score = f_classif if classification else f_regression
                else:
                    base = mutual_info_classif if classification else mutual_info_regression
                    score = lambda a, b: base(a, b, random_state=self.ctx.seed)  # noqa: E731
                chooser = SelectKBest(score, k=min(self.p["k"], len(cols))).fit(x, y)
                keep = set(np.array(cols)[chooser.get_support()])
            elif method == "rfe":
                from sklearn.linear_model import LogisticRegression, Ridge

                estimator = LogisticRegression(max_iter=1000) if classification else Ridge()
                chooser = RFE(estimator, n_features_to_select=min(self.p["k"], len(cols))).fit(x, y)
                keep = set(np.array(cols)[chooser.get_support()])
            else:
                forest = (RandomForestClassifier if classification else RandomForestRegressor)(
                    n_estimators=100, random_state=self.ctx.seed, n_jobs=1
                ).fit(x, y)
                limit = self.p["importanceThreshold"]
                limit = forest.feature_importances_.mean() if limit is None else limit
                keep = {c for c, imp in zip(cols, forest.feature_importances_) if imp >= limit}
            self.drop = [c for c in cols if c not in keep]
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        return frame.drop(columns=self.drop)


class Reducer(_Picklable):
    def __init__(self, p: dict[str, Any], ctx: Ctx):
        self.p, self.ctx = p, ctx
        self.columns: list[str] = []
        self.pca: Any = None

    def fit(self, train: pd.DataFrame) -> "Reducer":
        from sklearn.decomposition import PCA

        self.columns = self.ctx.feature_columns(train, numeric_only=True)
        if train[self.columns].isna().any().any():
            raise ValueError("reduce_dimensions: fill missing values first")
        n = self.p["n_components"]
        n = int(n) if float(n).is_integer() and n >= 1 else float(n)
        self.pca = PCA(n_components=n, whiten=self.p["whiten"], svd_solver="full", random_state=self.ctx.seed)
        self.pca.fit(train[self.columns])
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        assert self.pca is not None
        parts = self.pca.transform(frame[self.columns])
        names = [f"pc{i + 1}" for i in range(parts.shape[1])]
        return frame.drop(columns=self.columns).assign(**{n: parts[:, i] for i, n in enumerate(names)})


# --- step functions ---------------------------------------------------------------------------
def _learned(data: Data, step: str, node_id: str, ctx: Ctx, transformer: Any) -> Data:
    transformer.fit(data.fit_frame(step))
    ctx.fitted[node_id] = transformer
    # empty parts (for example validation and test when the split is "none") pass through unchanged
    return data.map(lambda part, frame: transformer.transform(frame, part) if len(frame) else frame)


def impute(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    _check_columns(data.fit_frame("impute"), p["columns"], ctx, "impute")
    return _learned(data, "impute", node_id, ctx, Imputer(p))


def handle_outliers(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    frame = data.fit_frame("handle_outliers")
    _check_columns(frame, p["columns"], ctx, "handle_outliers")
    return _learned(data, "handle_outliers", node_id, ctx, OutlierBounds(p))


def encode(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    _check_columns(data.fit_frame("encode"), p["columns"], ctx, "encode")
    return _learned(data, "encode", node_id, ctx, Encoder(p, ctx.target, ctx.seed))


def scale(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    train = data.fit_frame("scale")
    columns = p["columns"] or ctx.feature_columns(train, numeric_only=True)
    _check_columns(train, columns, ctx, "scale")
    return _learned(data, "scale", node_id, ctx, Scaler(p, columns))


def select_features(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    data.fit_frame("select_features")
    return _learned(data, "select_features", node_id, ctx, Selector(p, ctx))


def reduce_dimensions(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    data.fit_frame("reduce_dimensions")
    return _learned(data, "reduce_dimensions", node_id, ctx, Reducer(p, ctx))


class Deriver(_Picklable):
    """Builds one new column. The bin edges are the only thing it learns, from the training rows."""

    #: How the file writes the dates, so that new rows are read the same way. None: each table tells for itself.
    day_first: bool | None = None

    def __init__(self, p: dict[str, Any]):
        self.p = p
        self.edges: np.ndarray | None = None

    def fit(self, train: pd.DataFrame) -> "Deriver":
        if self.p["kind"] == "bin":
            column = train[self.p["sourceColumns"][0]]
            self.edges = np.linspace(column.min(), column.max(), self.p["bins"] + 1)[1:-1]
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        p = self.p
        kind, name, sources = p["kind"], p["newName"], p["sourceColumns"]
        missing = [s for s in sources if s not in frame.columns]
        if missing:
            raise KeyError(f"derive_feature: no such column {', '.join(repr(m) for m in missing)}")
        a = frame[sources[0]]
        b = frame[sources[1]] if len(sources) > 1 else None
        if kind == "date_part":
            dates = read_dates(a, self.day_first)
            value = {"year": dates.dt.year, "month": dates.dt.month, "day": dates.dt.day,
                     "weekday": dates.dt.dayofweek, "hour": dates.dt.hour}[p["datePart"]]
        elif kind in ("ratio", "difference", "product"):
            if b is None:
                raise ValueError(f"derive_feature: '{kind}' needs two source columns")
            value = a / b.where(b != 0) if kind == "ratio" else a - b if kind == "difference" else a * b
        elif kind == "lag":
            value = a.shift(p["periods"])
        elif kind == "rolling_mean":
            value = a.shift(1).rolling(p["window"], min_periods=1).mean()
        elif kind == "cyclical":
            angle = 2 * np.pi * a / p["period"]
            return frame.assign(**{f"{name}_sin": np.sin(angle).astype("float64"), f"{name}_cos": np.cos(angle).astype("float64")})
        elif kind == "log":
            value = np.log(a.where(a > 0))
        elif kind == "polynomial":
            value = a ** p["degree"]
        else:
            value = pd.Series(np.digitize(a, self.edges), index=a.index).where(a.notna())
        return frame.assign(**{name: value.astype("float64")})


def custom_code(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    """The user's own code. It never sees more than the mode allows (see custom.py)."""
    from .custom import CustomStep

    step = CustomStep(p["code"], p["mode"], ctx.target, ctx.seed, p["timeLimitSeconds"])
    data.fit_frame("custom_code")  # the code runs after the split, so no mode can see a table with test rows in it
    if p["mode"] == "learn":
        return _learned(data, "custom_code", node_id, ctx, step)
    ctx.fitted[node_id] = step
    return data.map(lambda part, frame: step.transform(frame, part) if len(frame) else frame)


def derive_feature(data: Data, p: dict[str, Any], ctx: Ctx, node_id: str) -> Data:
    deriver = Deriver(p)
    if p["kind"] == "bin":  # the bin edges come from the training rows, so this kind needs the split first
        deriver.fit(data.fit_frame("derive_feature (bin)"))
    elif p["kind"] == "date_part":
        deriver.day_first = ctx.day_first(p["sourceColumns"][0])
    ctx.fitted[node_id] = deriver
    return data.map(lambda part, frame: deriver.transform(frame, part))
