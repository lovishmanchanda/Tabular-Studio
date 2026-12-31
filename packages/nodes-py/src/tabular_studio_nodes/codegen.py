"""Writes a pipeline out as plain Python (pandas and scikit-learn, with XGBoost or LightGBM for those
models): a script or a notebook.

The code redoes what the app did, step by step, on the same file. It learns from the training
rows only, with the same seed, so it gives the same scores. It does not need Tabular Studio to run.
Each step becomes one section: a title, one sentence on what it does, and its code.
"""

from __future__ import annotations

import inspect
import json
import re
from dataclasses import dataclass
from typing import Any

from . import dates
from .cutoff import SCRIPT_HELPER, SCRIPT_SCORES
from .registry import resolve_params


@dataclass
class Section:
    title: str
    note: str
    code: str


def fill(template: str, **values: Any) -> str:
    """Puts values into a template. Placeholders look like @name@, so the code can use braces freely."""
    out = template
    for key, value in values.items():
        out = out.replace(f"@{key}@", value if isinstance(value, str) else repr(value))
    return out.strip("\n")


def lit(value: Any) -> str:
    return repr(value)


def _safe(node_id: str) -> str:
    return re.sub(r"\W", "_", node_id)


HELPERS = '''
def apply_all(parts, fn):
    """Runs a step on the training, validation and test rows. Empty parts are left alone."""
    return {name: (fn(frame, name) if len(frame) else frame) for name, frame in parts.items()}


def numeric_features(frame):
    return [c for c in frame.columns if c not in SPECIAL and pd.api.types.is_numeric_dtype(frame[c])]
'''

SPLIT_HELPERS = '''
def split_sizes(n, ratios):
    train = int(round(n * ratios[0]))
    validation = min(int(round(n * ratios[1])), n - train)
    return train, validation, n - train - validation


def take_parts(frame, order, ratios):
    a, b, _ = split_sizes(len(order), ratios)
    cuts = {"train": order[:a], "validation": order[a:a + b], "test": order[a + b:]}
    return {name: frame.iloc[idx].reset_index(drop=True) for name, idx in cuts.items()}
'''

DATE_HELPERS = "\n\n" + "\n\n".join(inspect.getsource(f) for f in (dates.as_text, dates.day_comes_first, dates.read_dates, dates.time_order))

SCORE_HELPER = '''def without_nan(scores):
    """The scores, with None for one these rows cannot give, such as R2 on a single row."""
    return {name: float(s) if s is not None and np.isfinite(s) else None for name, s in scores.items()}'''

MODEL_IMPORTS = {
    "dummy": "from sklearn.dummy import DummyClassifier, DummyRegressor",
    "linear_regression": "from sklearn.linear_model import LinearRegression",
    "ridge": "from sklearn.linear_model import Ridge",
    "lasso": "from sklearn.linear_model import Lasso",
    "elastic_net": "from sklearn.linear_model import ElasticNet",
    "extra_trees": "from sklearn.ensemble import ExtraTreesClassifier, ExtraTreesRegressor",
    "lightgbm": "from lightgbm import LGBMClassifier, LGBMRegressor",
    "bagging": "from sklearn.ensemble import BaggingClassifier, BaggingRegressor",
    "voting": "from sklearn.ensemble import VotingClassifier, VotingRegressor",
    "stacking": "from sklearn.ensemble import StackingClassifier, StackingRegressor",
    "adaboost": "from sklearn.ensemble import AdaBoostClassifier, AdaBoostRegressor",
    "hist_gradient_boosting": "from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor",
    "logistic_regression": "from sklearn.linear_model import LogisticRegression",
    "decision_tree": "from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor",
    "random_forest": "from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor",
    "gradient_boosting": "from xgboost import XGBClassifier, XGBRegressor",
    "knn": "from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor",
    "svm": "from sklearn.svm import SVC, SVR",
    "naive_bayes": "from sklearn.naive_bayes import GaussianNB",
    "mlp": "from sklearn.neural_network import MLPClassifier, MLPRegressor",
}


class Writer:
    def __init__(self, pipeline: dict, run: dict | None = None) -> None:
        self.pipeline = pipeline
        self.run = run or {}
        self.task = pipeline["task"]["type"]
        if self.task not in ("regression", "classification"):
            raise ValueError("E_INVALID_PARAM: code export is available for regression and classification models")
        columns = pipeline["dataset"]["columns"]
        pick = lambda role: [c["name"] for c in columns if c["role"] == role]  # noqa: E731
        self.target = (pick("target") or [None])[0]
        self.reference = (pick("reference") or [None])[0]
        self.excluded = pick("exclude")
        self.seed = pipeline["project"]["seed"]
        self.sections: list[Section] = []
        self.imports: set[str] = {"import json", "import sys", "import numpy as np", "import pandas as pd"}
        self.split_done = False
        #: the columns some step reads as dates
        self.dates = [p["timeColumn"] if node["type"] == "split" else p["sourceColumns"][0]
                      for node in pipeline["nodes"] for p in [resolve_params(node, self.task)]
                      if p.get("strategy") == "time" or p.get("kind") == "date_part"]
        self.model_algorithm: str | None = None
        self.cutoff = self.run.get("cutoff")
        self.metrics = ["rmse", "mae", "r2"] if self.task == "regression" else ["accuracy", "f1", "roc_auc"]

    # --- helpers ---------------------------------------------------------------------------
    def add(self, title: str, note: str, code: str) -> None:
        self.sections.append(Section(title, note, code))

    def apply(self, fn: str, learned: bool = False) -> str:
        if learned and not self.split_done:
            raise ValueError("E_INVALID_PARAM: a step that learns from data must come after the split")
        if self.split_done:
            return f"parts = apply_all(parts, {fn})" if learned else f"parts = {{name: {fn}(frame) for name, frame in parts.items()}}"
        return f"df = {fn}(df)"

    def numeric_columns(self, columns: list[str] | None) -> str:
        return lit(columns) if columns else "numeric_features(parts['train'])"

    # --- steps -----------------------------------------------------------------------------
    def load_csv(self, node: dict, p: dict) -> None:
        note, before, source = "Reads the file with the same settings as in the app.", "", "DATA_FILE"
        how: dict[str, Any] = {}
        if p["sheet"] is None:
            how = {"sep": p["delimiter"], "encoding": p["encoding"], **({"skiprows": p["skipRows"]} if p["skipRows"] else {})}
        else:
            self.imports.add("import io")
            note = "Turns the sheet into CSV text, as the app does, and reads that. Needs python-calamine to open the spreadsheet."
            before = fill(
                'cells = pd.read_excel(\n    DATA_FILE,\n    sheet_name=@sheet@,\n    skiprows=@skip@,\n    header=None,\n    dtype=object,\n    na_values=[""],\n    keep_default_na=False,\n    engine="calamine",\n)\n'
                'cells = cells.dropna(how="all").dropna(axis=1, how="all")  # completely blank rows and columns',
                sheet=lit(p["sheet"]), skip=p["skipRows"],
            )
            source = "io.StringIO(cells.to_csv(index=False, header=False))"
        how |= {"header": 0 if p["header"] else None, "na_values": p["missingMarkers"], "keep_default_na": False,
                "nrows": p["sampleRows"], "parse_dates": p["dateColumns"] or False}
        settings = "".join(f"    {name}={lit(value)},\n" for name, value in how.items())
        read = f'df = pd.read_csv(\n    {source},\n{settings})\nprint(f"Read {{len(df)}} rows and {{df.shape[1]}} columns")'
        first = self.dates and f"# whether the file writes the day before the month\nDAY_FIRST = {{c: day_comes_first(df[c]) for c in {lit(sorted(set(self.dates)))} if c in df}}"
        self.add("Read the file", note, "\n".join(filter(None, [before, read, first])))

    def drop_columns(self, node: dict, p: dict) -> None:
        fn = f"drop_{_safe(node['id'])}"
        self.add("Drop columns", f"Removes {len(p['columns'])} column(s) that are not wanted.",
                 fill("def @fn@(frame):\n    return frame.drop(columns=@cols@)\n\n\n@apply@", fn=fn, cols=p["columns"], apply=self.apply(fn)))

    def drop_duplicates(self, node: dict, p: dict) -> None:
        fn = f"dedupe_{_safe(node['id'])}"
        keep = False if p["keep"] == "none" else p["keep"]
        self.add("Remove duplicate rows", "Keeps one copy of rows that are exact repeats.",
                 fill("def @fn@(frame):\n    return frame.drop_duplicates(subset=@subset@, keep=@keep@).reset_index(drop=True)\n\n\n@apply@",
                      fn=fn, subset=p["subset"], keep=lit(keep), apply=self.apply(fn)))

    def filter_rows(self, node: dict, p: dict) -> None:
        fn = f"filter_{_safe(node['id'])}"
        col, op, value = lit(p["column"]), p["operator"], lit(p.get("value"))
        series = f"frame[{col}]"
        mask = {
            "is_null": f"{series}.isna()", "not_null": f"{series}.notna()",
            "in": f"{series}.isin({value})", "not_in": f"~{series}.isin({value})",
        }.get(op) or f"({series} {op} {value}).fillna(False)"
        self.add("Keep only some rows", f"Keeps the rows where {p['column']} {op}.",
                 fill("def @fn@(frame):\n    return frame[@mask@].reset_index(drop=True)\n\n\n@apply@", fn=fn, mask=mask, apply=self.apply(fn)))

    def split(self, node: dict, p: dict) -> None:
        strategy, ratios = p["strategy"], p["ratios"]
        body = ""
        if strategy == "none":
            body = 'parts = {"train": df.reset_index(drop=True), "validation": df.iloc[0:0], "test": df.iloc[0:0]}'
        elif strategy in ("random", "time"):
            order = (f"np.argsort(time_order(df[{lit(p['timeColumn'])}], DAY_FIRST.get({lit(p['timeColumn'])})).to_numpy(), kind=\"stable\")" if strategy == "time"
                     else "rng.permutation(len(df))" if p["shuffle"] else "np.arange(len(df))")
            body = f"rng = np.random.default_rng(SEED)\norder = {order}\nparts = take_parts(df, order, RATIOS)"
        elif strategy == "stratified":
            column = p["stratifyColumn"] or self.target
            shuffle = "rng.permutation(rows)" if p["shuffle"] else "rows"
            body = fill(
                "rng = np.random.default_rng(SEED)\nbuckets = {\"train\": [], \"validation\": [], \"test\": []}\n"
                "for _, rows in df.groupby(@col@, sort=True, dropna=False).indices.items():\n"
                "    rows = @shuffle@\n    a, b, _ = split_sizes(len(rows), RATIOS)\n"
                "    buckets[\"train\"].append(rows[:a])\n    buckets[\"validation\"].append(rows[a:a + b])\n    buckets[\"test\"].append(rows[a + b:])\n"
                "parts = {name: df.iloc[np.sort(np.concatenate(chunks))].reset_index(drop=True) for name, chunks in buckets.items()}",
                col=lit(column), shuffle=shuffle,
            )
        else:  # group
            body = fill(
                "rng = np.random.default_rng(SEED)\ngroups = df[@col@]\nunique = rng.permutation(groups.dropna().unique())\ncounts = groups.value_counts()\n"
                "a, b, _ = split_sizes(len(df), RATIOS)\nassignment, seen = {}, 0\nfor g in unique:\n"
                "    assignment[g] = \"train\" if seen < a else \"validation\" if seen < a + b else \"test\"\n    seen += int(counts[g])\n"
                "label = groups.map(assignment).fillna(\"test\")\n"
                "parts = {name: df[label == name].reset_index(drop=True) for name in (\"train\", \"validation\", \"test\")}",
                col=lit(p["groupColumn"]),
            )
        check = "" if strategy == "none" else 'assert len(parts["train"]) > 0 and len(parts["test"]) > 0, "The split left the training or the test part empty"\n'
        target = "df[TARGET] = df[TARGET].infer_objects()  # True and False stay a yes/no column once empty rows are gone\n" if self.target else ""
        self.add(
            "Split the rows",
            "Divides the rows into training, validation and test parts. Everything that learns from data learns from training rows only.",
            f"RATIOS = {lit(ratios)}\n{target}{body}\n{check}print({{name: len(frame) for name, frame in parts.items()}})",
        )
        self.split_done = True

    def impute(self, node: dict, p: dict) -> None:
        fn, strategy, cols = f"impute_{_safe(node['id'])}", p["strategy"], p["columns"]
        if strategy == "iterative":
            self.imports.add("from sklearn.experimental import enable_iterative_imputer  # noqa: F401")
            self.imports.add("from sklearn.impute import IterativeImputer")
            learn = fill("knn = IterativeImputer(max_iter=10, random_state=0).fit(parts[\"train\"][@cols@])", cols=cols)
            fillcode = f"    frame[{lit(cols)}] = knn.transform(frame[{lit(cols)}])"
        elif strategy == "knn":
            self.imports.add("from sklearn.impute import KNNImputer")
            learn = fill("knn = KNNImputer(n_neighbors=@k@).fit(parts[\"train\"][@cols@])", k=p["knnNeighbors"], cols=cols)
            fillcode = f"    frame[{lit(cols)}] = knn.transform(frame[{lit(cols)}])"
        else:
            how = {"mean": ".mean()", "median": ".median()", "constant": ""}.get(strategy, ".mode(dropna=True).iloc[0]")
            if strategy == "constant":
                learn = fill("fill = {c: @v@ for c in @cols@}", v=lit(p["fillValue"]), cols=cols)
            else:
                learn = fill("fill = {c: parts[\"train\"][c]@how@ for c in @cols@}", how=how, cols=cols)
            fillcode = f"    for c in {lit(cols)}:\n        frame[c] = frame[c].fillna(fill[c])"
        marker = f"    for c in {lit(cols)}:\n        frame[f\"{{c}}_was_missing\"] = frame[c].isna().astype(\"int8\")\n" if p["addMissingIndicator"] else ""
        self.add(f"Fill missing values ({strategy})", "Learns the fill values from the training rows, then fills every part with them.",
                 f"{learn}\n\n\ndef {fn}(frame, part):\n    frame = frame.copy()\n{marker}{fillcode}\n    return frame\n\n\n{self.apply(fn, True)}")

    def handle_outliers(self, node: dict, p: dict) -> None:
        fn, method, cols = f"outliers_{_safe(node['id'])}", p["method"], p["columns"]
        action = p["action"]
        if method in ("isolation_forest", "local_outlier_factor"):
            if action == "clip":
                raise ValueError("E_INVALID_PARAM: this detector can flag or remove rows, not clip them")
            if method == "isolation_forest":
                self.imports.add("from sklearn.ensemble import IsolationForest")
                make = f"IsolationForest(contamination={lit(p['contamination'])}, random_state=0)"
            else:
                self.imports.add("from sklearn.neighbors import LocalOutlierFactor")
                make = f"LocalOutlierFactor(n_neighbors=max(2, min({lit(int(p['neighbors']))}, len(parts[\"train\"]) - 1)), contamination={lit(p['contamination'])}, novelty=True)"
            keep = ("    frame[\"unusual_row\"] = unusual.astype(\"int8\")" if action == "flag"
                    else "    if part == \"train\":  # only training rows are removed\n        frame = frame[~unusual].reset_index(drop=True)")
            self.add(f"Handle outliers ({method.replace('_', ' ')}, {action})", "Learns which rows look unusual from the training rows only.",
                     f"OUTLIER_COLUMNS = {lit(cols)}\nforest = {make}.fit(parts[\"train\"][OUTLIER_COLUMNS])\n\n\n"
                     f"def {fn}(frame, part):\n    frame = frame.copy()\n    unusual = pd.Series(forest.predict(frame[OUTLIER_COLUMNS]) == -1, index=frame.index)\n"
                     f"{keep}\n    return frame\n\n\n{self.apply(fn, True)}")
            return
        if method == "iqr":
            bound = "q1, q3 = s.quantile(0.25), s.quantile(0.75)\n    bounds[c] = (q1 - T * (q3 - q1), q3 + T * (q3 - q1))"
        elif method == "zscore":
            bound = "bounds[c] = (s.mean() - T * s.std(), s.mean() + T * s.std())"
        else:
            bound = f"bounds[c] = (s.quantile({p['lowerPercentile'] / 100!r}), s.quantile({p['upperPercentile'] / 100!r}))"
        action = p["action"]
        body = {
            "clip": "    for c, (lo, hi) in bounds.items():\n        frame[c] = frame[c].clip(lo, hi)",
            "flag": "    for c in bounds:\n        frame[f\"{c}_outlier\"] = outside[c].astype(\"int8\")",
        }.get(action, "    if part == \"train\":  # only training rows are removed\n        frame = frame[~outside.any(axis=1)].reset_index(drop=True)")
        learn = (f"T = {lit(p.get('threshold'))}\nbounds = {{}}\nfor c in {lit(cols)}:\n    s = parts[\"train\"][c].dropna()\n    {bound}\n"
                 "    if not bounds[c][1] > bounds[c][0]:  # most values are the same, so the usual range is one value: leave the column alone\n        del bounds[c]")
        self.add(f"Handle outliers ({method}, {action})", "Learns the limits from the training rows only.",
                 f"{learn}\n\n\ndef {fn}(frame, part):\n    frame = frame.copy()\n"
                 "    outside = pd.DataFrame({c: (frame[c] < lo) | (frame[c] > hi) for c, (lo, hi) in bounds.items()}, index=frame.index)\n"
                 f"{body}\n    return frame\n\n\n{self.apply(fn, True)}")

    def encode(self, node: dict, p: dict) -> None:
        fn, method, cols = f"encode_{_safe(node['id'])}", p["method"], p["columns"]
        if method == "tfidf":
            self.imports.add("from sklearn.feature_extraction.text import TfidfVectorizer")
            self.add("Turn text into numbers (TF-IDF)", "Keeps the most common words and word pairs of the training rows, one number column each.",
                     fill("ENCODE_COLUMNS = @cols@\nvectorizers = {c: TfidfVectorizer(max_features=@n@, ngram_range=(1, 2)).fit(parts[\"train\"][c].fillna(\"\").astype(str)) for c in ENCODE_COLUMNS}\n\n\n"
                          "def @fn@(frame, part):\n    frame = frame.copy()\n    for c in ENCODE_COLUMNS:\n        vectorizer = vectorizers[c]\n"
                          "        matrix = vectorizer.transform(frame[c].fillna(\"\").astype(str)).toarray()\n"
                          "        words = {f\"{c}_tfidf_{w}\": matrix[:, i].astype(\"float64\") for i, w in enumerate(vectorizer.get_feature_names_out())}\n"
                          "        frame = frame.drop(columns=[c]).assign(**words)\n    return frame\n\n\n@apply@",
                          cols=cols, n=p["tfidfFeatures"], fn=fn, apply=self.apply(fn, True)))
            return
        if method == "target":
            self.imports.add("from sklearn.preprocessing import TargetEncoder")
            smooth = "auto" if p["smooth"] is None else float(p["smooth"])
            self.add("Turn categories into numbers (target encoding)",
                     "Each value becomes the average answer of the training rows that have it. Training rows are encoded from the other folds, so a row's own answer never reaches its own value.",
                     fill("ENCODE_COLUMNS = @cols@\nte = TargetEncoder(smooth=@smooth@, cv=@cv@, shuffle=True, random_state=SEED)\n"
                          "train_encoded = te.fit_transform(parts[\"train\"][ENCODE_COLUMNS], parts[\"train\"][TARGET])\n"
                          "te_names = list(ENCODE_COLUMNS) if len(te.get_feature_names_out()) == len(ENCODE_COLUMNS) else [str(n) for n in te.get_feature_names_out()]\n\n\n"
                          "def @fn@(frame, part):\n    values = train_encoded if part == \"train\" else te.transform(frame[ENCODE_COLUMNS])\n"
                          "    frame = frame.drop(columns=ENCODE_COLUMNS)\n    return frame.assign(**{n: values[:, i].astype(\"float64\") for i, n in enumerate(te_names)})\n\n\n@apply@",
                          cols=cols, smooth=lit(smooth), cv=p["cv"], fn=fn, apply=self.apply(fn, True)))
            return
        if method == "hashing":
            self.imports.add("from sklearn.feature_extraction import FeatureHasher")
            self.add("Turn categories into numbers (hashing)", "Hashes each value into a fixed number of columns. Nothing is learned from the data.",
                     fill("ENCODE_COLUMNS = @cols@\n\n\ndef @fn@(frame, part):\n    frame = frame.copy()\n    for c in ENCODE_COLUMNS:\n"
                          "        hashed = FeatureHasher(n_features=@n@, input_type=\"string\", alternate_sign=False).transform([[str(v)] for v in frame[c]]).toarray()\n"
                          "        new = {f\"{c}_h{i}\": hashed[:, i].astype(\"float64\") for i in range(@n@)}\n"
                          "        frame = frame.drop(columns=[c]).assign(**new)\n    return frame\n\n\n@apply@",
                          cols=cols, fn=fn, n=p["hashBuckets"], apply=self.apply(fn, True)))
            return
        learn = fill(
            "ENCODE_COLUMNS = @cols@\nkept, has_other, freq = {}, {}, {}\nfor c in ENCODE_COLUMNS:\n"
            "    counts = parts[\"train\"][c].value_counts(dropna=True)\n    keep = list(counts.index[:@limit@]) if @limit@ else list(counts.index)\n"
            "    kept[c] = sorted(keep, key=str)\n    has_other[c] = len(keep) < len(counts)\n    freq[c] = (counts / counts.sum()).to_dict()",
            cols=cols, limit=p["maxCategories"],
        )
        check = ""
        if p["handleUnknown"] == "error":
            check = ("        unseen = set(frame[c].dropna().unique()) - set(freq[c])\n"
                     "        if unseen:\n            raise ValueError(f\"{c} has values not seen in the training rows: {sorted(map(str, unseen))[:5]}\")\n")
        if method == "onehot":
            make = f"        for cat in {'cats[1:]' if p['dropFirst'] else 'cats'}:\n            new[f\"{{c}}={{cat}}\"] = (mapped == cat).astype(\"float32\")"
        elif method == "ordinal":
            make = (f"        order = {lit(p['ordinalOrder'] or {})}.get(c) or [str(x) for x in cats]\n"
                    "        position = {str(v): i for i, v in enumerate(order)}\n"
                    "        new[c] = mapped.map(lambda v: position.get(str(v), -1)).astype(\"int64\")")
        elif method == "frequency":
            make = "        new[c] = mapped.map(lambda v: freq[c].get(v, 0.0)).astype(\"float64\")"
        else:
            make = ("        position = {str(v): i + 1 for i, v in enumerate(cats)}\n"
                    "        codes = mapped.map(lambda v: position.get(str(v), 0)).astype(\"int64\")\n"
                    "        for bit in range(max(1, int(np.ceil(np.log2(len(cats) + 1))))):\n"
                    "            new[f\"{c}_b{bit}\"] = pd.Series((codes.to_numpy() >> bit) & 1, index=codes.index).astype(\"int8\")")
        self.add(f"Turn categories into numbers ({method})", "Learns the category list from the training rows. Categories seen only later become one extra group.",
                 f"{learn}\n\n\ndef {fn}(frame, part):\n    frame = frame.copy()\n    for c in ENCODE_COLUMNS:\n{check}"
                 "        known = set(kept[c])\n        mapped = frame[c].map(lambda v: v if pd.isna(v) or v in known else \"__other__\")\n"
                 "        cats = kept[c] + ([\"__other__\"] if has_other[c] else [])\n        new = {}\n"
                 f"{make}\n        frame = frame.drop(columns=[c]).assign(**new)\n    return frame\n\n\n{self.apply(fn, True)}")

    def scale(self, node: dict, p: dict) -> None:
        fn, method = f"scale_{_safe(node['id'])}", p["method"]
        cls = {"standard": "StandardScaler()", "minmax": f"MinMaxScaler(feature_range={lit(tuple(p.get('featureRange') or (0, 1)))})",
               "robust": "RobustScaler()", "yeojohnson": 'PowerTransformer(method="yeo-johnson")', "boxcox": 'PowerTransformer(method="box-cox")',
               "quantile_uniform": 'QuantileTransformer(output_distribution="uniform", n_quantiles=min(1000, len(parts["train"])), random_state=0)',
               "quantile_normal": 'QuantileTransformer(output_distribution="normal", n_quantiles=min(1000, len(parts["train"])), random_state=0)',
               }.get(method, "MaxAbsScaler()")
        self.imports.add("from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, PowerTransformer, QuantileTransformer, RobustScaler, StandardScaler")
        self.add(f"Scale numbers ({method})", "Learns the scaling from the training rows only.",
                 fill("SCALE_COLUMNS = @cols@\nscaler = @cls@.fit(parts[\"train\"][SCALE_COLUMNS])\n\n\ndef @fn@(frame, part):\n    frame = frame.copy()\n"
                      "    frame[SCALE_COLUMNS] = scaler.transform(frame[SCALE_COLUMNS]).astype(\"float64\")\n    return frame\n\n\n@apply@",
                      cols=self.numeric_columns(p["columns"]), cls=cls, fn=fn, apply=self.apply(fn, True)))

    def select_features(self, node: dict, p: dict) -> None:
        fn, method = f"select_{_safe(node['id'])}", p["method"]
        head = "cols = numeric_features(parts[\"train\"])\n"
        if method == "variance":
            body = f"variance = parts[\"train\"][cols].var(ddof=0)\ndrop = [c for c in cols if variance[c] <= {lit(p['varianceThreshold'])}]"
        elif method == "correlation":
            body = f"corr = parts[\"train\"][cols].corr().abs()\ndrop = [c for j, c in enumerate(cols) if (corr.iloc[:j, j] > {lit(p['correlationThreshold'])}).any()]"
        else:
            clf = self.task == "classification"
            x = "x = parts[\"train\"][cols].fillna(parts[\"train\"][cols].median())\ny = parts[\"train\"][TARGET]\n"
            if method == "kbest":
                self.imports.add("from sklearn.feature_selection import SelectKBest, f_classif, f_regression")
                body = x + f"chooser = SelectKBest({'f_classif' if clf else 'f_regression'}, k=min({lit(p['k'])}, len(cols))).fit(x, y)\nkeep = set(np.array(cols)[chooser.get_support()])\ndrop = [c for c in cols if c not in keep]"
            elif method == "mutual_info":
                self.imports.add("from sklearn.feature_selection import SelectKBest, mutual_info_classif, mutual_info_regression")
                base = "mutual_info_classif" if clf else "mutual_info_regression"
                body = x + f"chooser = SelectKBest(lambda a, b: {base}(a, b, random_state=SEED), k=min({lit(p['k'])}, len(cols))).fit(x, y)\nkeep = set(np.array(cols)[chooser.get_support()])\ndrop = [c for c in cols if c not in keep]"
            elif method == "rfe":
                self.imports.add("from sklearn.feature_selection import RFE")
                self.imports.add("from sklearn.linear_model import LogisticRegression, Ridge")
                body = x + f"chooser = RFE({'LogisticRegression(max_iter=1000)' if clf else 'Ridge()'}, n_features_to_select=min({lit(p['k'])}, len(cols))).fit(x, y)\nkeep = set(np.array(cols)[chooser.get_support()])\ndrop = [c for c in cols if c not in keep]"
            else:
                self.imports.add("from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor")
                limit = "forest.feature_importances_.mean()" if p["importanceThreshold"] is None else lit(p["importanceThreshold"])
                body = (x + f"forest = {'RandomForestClassifier' if clf else 'RandomForestRegressor'}(n_estimators=100, random_state=SEED, n_jobs=1).fit(x, y)\n"
                        f"limit = {limit}\ndrop = [c for c, imp in zip(cols, forest.feature_importances_) if imp < limit]")
        self.add(f"Choose features ({method})", "Decides which number columns to drop, from the training rows only.",
                 f"{head}{body}\n\n\ndef {fn}(frame, part):\n    return frame.drop(columns=drop)\n\n\n{self.apply(fn, True)}")

    def reduce_dimensions(self, node: dict, p: dict) -> None:
        fn = f"reduce_{_safe(node['id'])}"
        self.imports.add("from sklearn.decomposition import PCA")
        n = p["n_components"]
        n = int(n) if float(n).is_integer() and n >= 1 else float(n)
        self.add("Combine columns (PCA)", "Learns the new columns from the training rows only.",
                 fill("PCA_COLUMNS = numeric_features(parts[\"train\"])\npca = PCA(n_components=@n@, whiten=@w@, svd_solver=\"full\", random_state=SEED).fit(parts[\"train\"][PCA_COLUMNS])\n\n\n"
                      "def @fn@(frame, part):\n    comps = pca.transform(frame[PCA_COLUMNS])\n    names = [f\"pc{i + 1}\" for i in range(comps.shape[1])]\n"
                      "    return frame.drop(columns=PCA_COLUMNS).assign(**{name: comps[:, i] for i, name in enumerate(names)})\n\n\n@apply@",
                      n=n, w=p["whiten"], fn=fn, apply=self.apply(fn, True)))

    def custom_code(self, node: dict, p: dict) -> None:
        """The user's own code, written into the script as it is, so the script does what the app did."""
        if not self.split_done:
            raise ValueError("E_INVALID_PARAM: your own code runs after the split")
        fn, mode, code = f"custom_{_safe(node['id'])}", p["mode"], p["code"]
        learn = mode == "learn"
        names = "fit, transform" if learn else "transform"
        if '"""' in code or "'''" in code:  # indenting would change the text inside a multi-line string, so keep the code exactly
            make = (f"def {fn}_make():\n    scope = {{\"pd\": pd, \"np\": np, \"TARGET\": TARGET, \"SEED\": SEED}}\n"
                    f"    exec({code!r}, scope)\n    return {', '.join(f'scope[{n!r}]' for n in names.split(', '))}")
        else:
            body = "\n".join(("    " + line) if line.strip() else "" for line in code.strip("\n").splitlines())
            make = f"def {fn}_make():\n{body}\n    return {names}"
        if mode == "each":
            use = f"{fn}_transform = {fn}_make()\nparts = apply_all(parts, lambda frame, part: {fn}_transform(frame.copy()))"
        elif mode == "train":
            use = f"{fn}_transform = {fn}_make()\nparts[\"train\"] = {fn}_transform(parts[\"train\"].copy()).reset_index(drop=True)"
        else:
            use = (f"{fn}_fit, {fn}_transform = {fn}_make()\n{fn}_state = {fn}_fit(parts[\"train\"].copy())  # learns from the training rows only\n"
                   f"parts = apply_all(parts, lambda frame, part: {fn}_transform(frame.copy(), {fn}_state))")
        what = {"each": "every part, separately", "train": "the training rows only", "learn": "every part, after learning from the training rows only"}[mode]
        self.add("Your own code", f"Your code, applied to {what}.", f"{make}\n\n\n{use}")

    def derive_feature(self, node: dict, p: dict) -> None:
        fn, kind, sources, name = f"derive_{_safe(node['id'])}", p["kind"], p["sourceColumns"], p["newName"]
        a = f"frame[{lit(sources[0])}]"
        b = f"frame[{lit(sources[1])}]" if len(sources) > 1 else None
        learn = ""
        if kind == "date_part":
            part = {"year": "year", "month": "month", "day": "day", "weekday": "dayofweek", "hour": "hour"}[p["datePart"]]
            value = f"read_dates({a}, DAY_FIRST.get({lit(sources[0])})).dt.{part}"
        elif kind == "ratio":
            value = f"{a} / {b}.where({b} != 0)"
        elif kind == "difference":
            value = f"{a} - {b}"
        elif kind == "product":
            value = f"{a} * {b}"
        elif kind == "cyclical":
            period = lit(p["period"])
            self.add(f"New columns {name}_sin and {name}_cos", f"Turns {sources[0]} into a point on a circle of length {p['period']}, so the end of the cycle sits next to its start.",
                     f"def {fn}(frame, part=None):\n    angle = 2 * np.pi * frame[{lit(sources[0])}] / {period}\n"
                     f"    return frame.assign(**{{{lit(name + '_sin')}: np.sin(angle).astype(\"float64\"), {lit(name + '_cos')}: np.cos(angle).astype(\"float64\")}})\n\n\n"
                     + (f"parts = apply_all(parts, {fn})" if self.split_done else f"df = {fn}(df)"))
            return
        elif kind == "log":
            value = f"np.log({a}.where({a} > 0))"
        elif kind == "lag":
            value = f"{a}.shift({lit(p['periods'])})"
        elif kind == "rolling_mean":
            value = f"{a}.shift(1).rolling({lit(p['window'])}, min_periods=1).mean()"
        elif kind == "polynomial":
            value = f"{a} ** {lit(p['degree'])}"
        else:
            learn = f"column = parts[\"train\"][{lit(sources[0])}]\nedges = np.linspace(column.min(), column.max(), {lit(p['bins'])} + 1)[1:-1]\n\n\n"
            value = f"pd.Series(np.digitize({a}, edges), index={a}.index).where({a}.notna())"
        if kind == "bin" and not self.split_done:
            raise ValueError("E_INVALID_PARAM: grouping into bins learns from the training rows, so it must come after the split")
        self.add(f"New column {name}", f"Builds {name} ({kind}) from {', '.join(sources)}.",
                 f"{learn}def {fn}(frame, part=None):\n    return frame.assign(**{{{lit(name)}: ({value}).astype(\"float64\")}})\n\n\n"
                 + (f"parts = apply_all(parts, {fn})" if self.split_done else f"df = {fn}(df)"))

    # --- model -----------------------------------------------------------------------------
    def estimator(self, algorithm: str, p: dict) -> str:
        clf = self.task == "classification"
        pick = lambda a, b: a if clf else b  # noqa: E731

        def call(name: str, tail: str = "", **kv: Any) -> str:
            body = ", ".join(f"{k}={lit(v)}" for k, v in kv.items())
            return f"{name}({body}{', ' + tail if tail and body else tail})"

        def criterion() -> str:
            allowed = ("gini", "entropy", "log_loss") if clf else ("squared_error", "absolute_error", "friedman_mse", "poisson")
            chosen = p.get("criterion") or allowed[0]
            if chosen not in allowed:
                raise ValueError(f"E_INVALID_PARAM: '{chosen}' cannot be used to predict {'a category' if clf else 'a number'}")
            return chosen

        weight = {"class_weight": p.get("class_weight")} if clf else {}
        features = None if p.get("max_features") == "all" else p.get("max_features")
        if algorithm in ("bagging", "voting", "stacking"):
            from .steps_model import member_algorithm, member_params

            def member(name: str) -> str:
                inner = member_algorithm(name, self.task)
                self.imports.add(MODEL_IMPORTS[inner])
                return self.estimator(inner, member_params(inner, self.task))

            if algorithm == "bagging":
                return call(pick("BaggingClassifier", "BaggingRegressor"), f"estimator={member(p['base_model'])}, n_jobs=1, random_state=SEED",
                            n_estimators=p["n_estimators"], max_samples=float(p["max_samples"]), max_features=float(p["max_features"]), bootstrap=p["bootstrap"])
            if len(p["members"]) < 2 or len(set(p["members"])) != len(p["members"]):
                raise ValueError("E_INVALID_PARAM: choose at least two different models to combine")
            listed = "[" + ", ".join(f"({lit(n)}, {member(n)})" for n in p["members"]) + "]"
            if algorithm == "voting":
                return f"VotingClassifier(estimators={listed}, voting={lit(p['voting'])}, n_jobs=1)" if clf else f"VotingRegressor(estimators={listed}, n_jobs=1)"
            self.imports.add("from sklearn.linear_model import LogisticRegression, Ridge")
            final = "LogisticRegression(max_iter=1000)" if clf else "Ridge()"
            return f"{pick('StackingClassifier', 'StackingRegressor')}(estimators={listed}, final_estimator={final}, cv={lit(p['cv'])}, passthrough={lit(p['passthrough'])}, n_jobs=1)"
        if algorithm == "dummy":
            return call(pick("DummyClassifier", "DummyRegressor"))
        if algorithm == "linear_regression":
            return call("LinearRegression", fit_intercept=p["fit_intercept"], positive=p["positive"])
        if algorithm == "ridge":
            return call("Ridge", alpha=p["alpha"], fit_intercept=p["fit_intercept"], solver=p["solver"], tol=p["tol"])
        if algorithm == "lasso":
            return call("Lasso", "random_state=SEED", alpha=p["alpha"], max_iter=p["max_iter"], fit_intercept=p["fit_intercept"], tol=p["tol"], selection=p["selection"], positive=p["positive"])
        if algorithm == "elastic_net":
            return call("ElasticNet", "random_state=SEED", alpha=p["alpha"], l1_ratio=p["l1_ratio"], max_iter=p["max_iter"], fit_intercept=p["fit_intercept"], tol=p["tol"], selection=p["selection"], positive=p["positive"])
        if algorithm == "logistic_regression":
            penalty = p["penalty"]
            args = [f"C={'np.inf' if penalty == 'none' else lit(p['C'])}", f"max_iter={lit(p['max_iter'])}", f"class_weight={lit(p['class_weight'])}",
                    f"fit_intercept={lit(p['fit_intercept'])}", f"tol={lit(p['tol'])}"]
            if penalty == "l1":
                args += ["l1_ratio=1.0", 'solver="saga"']
            return f"LogisticRegression({', '.join(args)})"
        if algorithm == "decision_tree":
            return call(pick("DecisionTreeClassifier", "DecisionTreeRegressor"), "random_state=SEED", max_depth=p["max_depth"], min_samples_split=p["min_samples_split"],
                        min_samples_leaf=p["min_samples_leaf"], criterion=criterion(), max_features=features, splitter=p["splitter"],
                        max_leaf_nodes=p["max_leaf_nodes"], ccp_alpha=p["ccp_alpha"], **weight)
        if algorithm in ("random_forest", "extra_trees"):
            name = pick("RandomForestClassifier", "RandomForestRegressor") if algorithm == "random_forest" else pick("ExtraTreesClassifier", "ExtraTreesRegressor")
            return call(name, "n_jobs=1, random_state=SEED", n_estimators=p["n_estimators"], max_depth=p["max_depth"], min_samples_leaf=p["min_samples_leaf"],
                        max_features=features, bootstrap=p["bootstrap"], criterion=criterion(), min_samples_split=p["min_samples_split"],
                        max_leaf_nodes=p["max_leaf_nodes"], ccp_alpha=p["ccp_alpha"], max_samples=float(p["max_samples"]) if p["bootstrap"] and p["max_samples"] is not None else None, **weight)
        if algorithm == "lightgbm":
            return call(pick("LGBMClassifier", "LGBMRegressor"), "n_jobs=1, random_state=SEED, verbose=-1", n_estimators=p["n_estimators"], learning_rate=p["learning_rate"],
                        num_leaves=p["num_leaves"], max_depth=-1 if p["max_depth"] is None else p["max_depth"], min_child_samples=p["min_child_samples"],
                        subsample=p["subsample"], subsample_freq=1 if p["subsample"] < 1 else 0, colsample_bytree=p["colsample_bytree"],
                        reg_alpha=p["reg_alpha"], reg_lambda=p["reg_lambda"], min_split_gain=p["min_split_gain"], max_bin=p["max_bin"], **weight)
        if algorithm == "adaboost":
            extra: dict[str, Any] = {} if clf else {"loss": p["loss"]}
            tail = "random_state=SEED"
            if p["max_depth"] is not None:
                tail = f"estimator={pick('DecisionTreeClassifier', 'DecisionTreeRegressor')}(max_depth={lit(p['max_depth'])}), " + tail
                self.imports.add("from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor")
            return call(pick("AdaBoostClassifier", "AdaBoostRegressor"), tail, n_estimators=p["n_estimators"], learning_rate=p["learning_rate"], **extra)
        if algorithm == "hist_gradient_boosting":
            return call(pick("HistGradientBoostingClassifier", "HistGradientBoostingRegressor"), "early_stopping=False, random_state=SEED", max_iter=p["max_iter"],
                        learning_rate=p["learning_rate"], max_depth=p["max_depth"], min_samples_leaf=p["min_samples_leaf"], l2_regularization=p["l2_regularization"],
                        max_leaf_nodes=p["max_leaf_nodes"], max_bins=p["max_bins"], **weight)
        if algorithm == "gradient_boosting":
            return call(pick("XGBClassifier", "XGBRegressor"), 'tree_method="hist", n_jobs=1, random_state=SEED, early_stopping_rounds=stop', n_estimators=p["n_estimators"],
                        learning_rate=p["learning_rate"], max_depth=p["max_depth"], subsample=p["subsample"], min_child_weight=p["min_child_weight"],
                        colsample_bytree=p["colsample_bytree"], gamma=p["gamma"], reg_alpha=p["reg_alpha"], reg_lambda=p["reg_lambda"])
        if algorithm == "knn":
            return call(pick("KNeighborsClassifier", "KNeighborsRegressor"), "n_jobs=1", n_neighbors=p["n_neighbors"], weights=p["weights"], metric=p["metric"],
                        algorithm=p["neighbor_search"], leaf_size=p["leaf_size"])
        if algorithm == "svm":
            extra = {"degree": p["degree"]} if p["kernel"] == "poly" else {}
            extra.update({"class_weight": p["class_weight"]} if clf else {"epsilon": p["epsilon"]})
            return call(pick("SVC", "SVR"), C=p["C"], kernel=p["kernel"], gamma=p["gamma"], shrinking=p["shrinking"], tol=p["tol"], **extra)
        if algorithm == "naive_bayes":
            return f"GaussianNB(var_smoothing={lit(p['var_smoothing'])})"
        if algorithm == "mlp":
            return call(pick("MLPClassifier", "MLPRegressor"), "early_stopping=False, random_state=SEED", hidden_layer_sizes=tuple(p["hidden_layers"]), activation=p["activation"],
                        solver=p["optimizer"], learning_rate_init=p["learning_rate"], batch_size=p["batch_size"], max_iter=p["epochs"], alpha=p["l2"], tol=p["tol"])
        raise ValueError(f"E_INVALID_PARAM: code export does not cover the algorithm '{algorithm}' yet")

    def model(self, node: dict, p: dict) -> None:
        algorithm = p["algorithm"]
        self.model_algorithm = algorithm
        self.imports.add(MODEL_IMPORTS[algorithm])
        self.imports.add("from sklearn.preprocessing import LabelEncoder")
        clf = self.task == "classification"
        est = self.estimator(algorithm, p)
        rounds = p.get("early_stopping_rounds") if algorithm == "gradient_boosting" else None
        head = fill(
            "FEATURES = [c for c in parts[\"train\"].columns if c not in SPECIAL]\nbad = [c for c in FEATURES if not pd.api.types.is_numeric_dtype(parts[\"train\"][c])]\n"
            "if bad:\n    raise SystemExit(f\"These columns are not numbers yet: {bad}\")\n\n"
            "x_train, y_train = parts[\"train\"][FEATURES], parts[\"train\"][TARGET]\n"
            + ("encoder = LabelEncoder().fit(y_train)\ny_train = encoder.transform(y_train)\n" if clf else "encoder = None\n")
            + "x_valid = y_valid = None\nif len(parts[\"validation\"]) > 0:\n    x_valid, y_valid = parts[\"validation\"][FEATURES], parts[\"validation\"][TARGET]\n"
            + ("    known = y_valid.isin(encoder.classes_)\n    x_valid, y_valid = x_valid[known], encoder.transform(y_valid[known])\n" if clf else "")
        )
        stop_line = f"def make_model(stop={lit(rounds or None)}):" if algorithm == "gradient_boosting" else "def make_model():"
        fit = None
        if algorithm == "gradient_boosting" and rounds:
            fit = ("    if x_valid is not None and len(x_valid) > 0:\n        model = make_model()\n        model.fit(x_train, y_train, eval_set=[(x_valid, y_valid)], verbose=False)\n"
                   "    else:\n        model = make_model(stop=None)\n        model.fit(x_train, y_train)\n    return model")
        if algorithm == "mlp":
            fit = self.mlp_loop(p)
        if fit is None:
            fit = "    model = make_model()\n    model.fit(x_train, y_train)\n    return model"
        self.add(f"Train the model ({algorithm.replace('_', ' ')})", "Fits the model on the training rows. Validation rows are used only to stop early where that is switched on.",
                 f"{head}\n\n{stop_line}\n    return {est}\n\n\ndef fit_model():\n{fit}\n\n\nmodel = fit_model()\nprint(\"Trained\", type(model).__name__)")

    def mlp_loop(self, p: dict) -> str:
        """The training loop of the app: one epoch at a time, stopping when the validation loss stops improving."""
        clf = self.task == "classification"
        patience = int(p.get("patience") or 10) if p["early_stopping"] else None
        self.imports.add("from sklearn.metrics import log_loss, mean_squared_error")
        loss = ("round(float(log_loss(y_valid, model.predict_proba(x_valid), labels=np.unique(y_train))), 5)" if clf
                else "round(float(0.5 * mean_squared_error(y_valid, model.predict(x_valid))), 5)")
        partial = "model.partial_fit(x_train, y_train, classes=np.unique(y_train))" if clf else "model.partial_fit(x_train, y_train)"
        stop = (f"        elif epoch - best_epoch >= {patience}:\n            stopped = True\n            break\n" if patience else "")
        return (
            "    model = make_model()\n    have_valid = x_valid is not None and len(x_valid) > 0\n    best, best_epoch, stopped = None, 0, False\n"
            f"    for epoch in range(1, {int(p['epochs'])} + 1):\n        {partial}\n        train_loss = round(float(model.loss_), 5)\n"
            f"        valid_loss = {loss} if have_valid else train_loss\n"
            "        if best is None or valid_loss < best[0] - 1e-9:\n"
            "            best = (valid_loss, [w.copy() for w in model.coefs_], [b.copy() for b in model.intercepts_])\n            best_epoch = epoch\n"
            + stop
            + "    if stopped:\n        model.coefs_, model.intercepts_ = best[1], best[2]\n    return model"
        )

    # --- evaluation ------------------------------------------------------------------------
    def evaluation_helpers(self, names: list[str]) -> str:
        if self.task == "regression":
            self.imports.add("from sklearn import metrics as skm")
            return fill(
                SCORE_HELPER + '\n\n\nMETRICS = @names@\n\n\ndef evaluate(model, frame, names=METRICS):\n    """Scores of a model on the rows of a frame."""\n    y_true, y_pred = frame[TARGET], model.predict(frame[FEATURES])\n'
                '    table = {\n        "rmse": lambda: np.sqrt(skm.mean_squared_error(y_true, y_pred)),\n        "mae": lambda: skm.mean_absolute_error(y_true, y_pred),\n'
                '        "r2": lambda: skm.r2_score(y_true, y_pred),\n        "mape": lambda: skm.mean_absolute_percentage_error(y_true, y_pred),\n    }\n'
                '    return without_nan({name: table[name]() for name in names})', names=names)
        self.imports.add("from sklearn import metrics as skm")
        answers = "encoder.inverse_transform(np.asarray(model.predict(frame[FEATURES])).astype(int))"
        if self.cutoff:
            answers += " if cutoff is None else answers_at(model, frame, cutoff)"
        return fill(
            SCORE_HELPER + '\n\n\nMETRICS = @names@\n\n\ndef evaluate(model, frame, names=METRICS@option@):\n    """Scores of a model on the rows of a frame."""\n    y_true = frame[TARGET]\n'
            '    y_pred = @answers@\n    classes = encoder.classes_\n    binary = len(classes) == 2\n'
            '    average = "binary" if binary else "macro"\n    extra = {"pos_label": classes[1]} if binary else {}\n'
            '    if hasattr(model, "predict_proba"):\n        scores = model.predict_proba(frame[FEATURES])\n    elif hasattr(model, "decision_function"):\n        scores = model.decision_function(frame[FEATURES])\n    else:\n        scores = None\n'
            '    out = {}\n    for name in names:\n        try:\n            if name == "accuracy":\n                out[name] = skm.accuracy_score(y_true, y_pred)\n'
            '            elif name in ("f1", "precision", "recall"):\n                fn = {"f1": skm.f1_score, "precision": skm.precision_score, "recall": skm.recall_score}[name]\n'
            '                out[name] = fn(y_true, y_pred, average=average, zero_division=0, **extra)\n'
            '            elif name == "roc_auc" and scores is not None:\n                if binary:\n                    s = scores[:, 1] if scores.ndim == 2 else scores\n'
            '                    out[name] = skm.roc_auc_score(y_true == classes[1], s)\n                else:\n'
            '                    out[name] = skm.roc_auc_score(y_true, scores, multi_class="ovr", labels=classes)\n'
            '            elif name == "log_loss" and scores is not None:\n                out[name] = skm.log_loss(y_true, scores, labels=classes)\n'
            '            else:\n                out[name] = None\n        except (ValueError, IndexError):\n            out[name] = None\n    return without_nan(out)',
            names=names, answers=answers, option=", cutoff=None" if self.cutoff else "")

    def validate(self, node: dict, p: dict) -> None:
        names = p["metrics"] or self.metrics
        method = p["method"]
        helpers = self.evaluation_helpers(names)
        if method in ("none", "stability"):
            code = helpers
        elif method == "holdout":
            code = helpers + "\n\n\nif len(parts[\"validation\"]) == 0:\n    raise SystemExit(\"The split left no validation rows. Use a validation share above 0\")\nvalidation_scores = evaluate(model, parts[\"validation\"])\nprint(\"Validation scores\", json.dumps(validation_scores))"
        else:
            self.imports.add("from sklearn.model_selection import KFold, RepeatedKFold, StratifiedKFold, TimeSeriesSplit")
            k, shuffle = p["k"], p.get("shuffle")
            seed = "SEED" if shuffle else "None"
            if method == "time_series_split":
                folds = f"TimeSeriesSplit(n_splits={lit(k)})"
            elif method == "stratified_kfold":
                folds = f"StratifiedKFold({lit(k)}, shuffle={lit(bool(shuffle))}, random_state={seed})"
            elif method == "repeated_kfold":
                folds = f"RepeatedKFold(n_splits={lit(k)}, n_repeats={lit(p['repeats'])}, random_state=SEED)"
            else:
                folds = f"KFold({lit(k)}, shuffle={lit(bool(shuffle))}, random_state={seed})"
            make = "make_model(stop=None)" if self.model_algorithm == "gradient_boosting" else "make_model()"
            target = 'pd.Series(encoder.transform(parts["train"][TARGET]), index=parts["train"].index)' if self.task == "classification" else 'parts["train"][TARGET]'
            code = (helpers + f"\n\n\ntarget = {target}\nrows = []\nfor fit_idx, test_idx in {folds}.split(x_train, target):\n    est = {make}\n"
                    "    est.fit(x_train.iloc[fit_idx], target.iloc[fit_idx])\n    rows.append(evaluate(est, parts[\"train\"].iloc[test_idx]))\n"
                    "found = {name: [r[name] for r in rows if r[name] is not None] for name in METRICS}\n"
                    "validation_scores = {name: float(np.mean(scores)) if scores else None for name, scores in found.items()}\n"
                    "print(\"Validation scores (average over folds)\", json.dumps(validation_scores))")
        self.add("Check the model on rows it did not learn from", "The validation score is the one to compare models by. The test rows stay untouched here.", code)

    def cut_off(self) -> None:
        """The chosen cut-off, when there is one. The scores above it are at the model's own."""
        if self.cutoff:
            values = {name: lit(self.cutoff[name]) for name in ("value", "positive")}
            self.add("The chosen cut-off", "Chosen on the validation rows. The final test uses it.",
                     fill(f"{SCRIPT_HELPER}\n\n\n{SCRIPT_SCORES}", kind=self.cutoff["kind"], **values))

    def finish(self) -> None:
        names = self.metrics
        test_names = names
        self.add(
            "Final test (run once)",
            "The test rows have not been used for anything so far. Run this once, for the model you chose. Looking at the test score and then changing the model makes the score a poor guide.",
            fill('RUN_FINAL_TEST = False  # switch to True for the single, final check\n\nif RUN_FINAL_TEST:\n    test_scores = evaluate(model, parts["test"], @names@@option@)\n    print("Test scores", json.dumps(test_scores))\nelse:\n    print("Final test skipped. Set RUN_FINAL_TEST = True when you are ready.")', names=test_names, option=", cutoff=CUTOFF" if self.cutoff else ""),
        )

    # --- assemble --------------------------------------------------------------------------
    def build(self) -> list[Section]:
        for node in self.pipeline["nodes"]:
            kind = node["type"]
            p = resolve_params(node, self.task)
            if kind in ("validate",):
                self.validate(node, p)
            elif kind in ("test", "export_model", "tune", "stability_check"):
                continue
            else:
                getattr(self, kind)(node, p)
        if not any(s.title.startswith("Check the model") for s in self.sections):
            self.sections.append(Section("Check the model on rows it did not learn from", "", self.evaluation_helpers(self.metrics)))
        self.cut_off()
        self.finish()
        return [self.prelude()] + self.sections

    def prelude(self) -> Section:
        lines = sorted(self.imports, key=lambda i: (i.startswith("from"), i))
        special = [x for x in [self.target, self.reference, *self.excluded] if x]
        header = "\n".join(lines)
        code = (
            f"{header}\n\nDATA_FILE = sys.argv[1] if len(sys.argv) > 1 else {lit(self.pipeline['dataset']['source'].get('name', 'data.csv'))}\n"
            f"SEED = {self.seed}\nTARGET = {lit(self.target)}\nSPECIAL = set({lit(special)})  # the target and columns that are not features\n{HELPERS}"
            + (SPLIT_HELPERS if any(n["type"] == "split" for n in self.pipeline["nodes"]) else "")
            + (DATE_HELPERS if self.dates else "")
        )
        return Section("Setup", "Libraries, the file to read, the seed and small helpers. Pass a path as the first argument to use another copy of the file.", code.strip("\n"))


def _libraries(imports: set[str]) -> str:
    """The libraries the code needs, in words. XGBoost and LightGBM are named only when imported."""
    names = ["pandas", "scikit-learn"]
    names += [label for module, label in (("xgboost", "XGBoost"), ("lightgbm", "LightGBM"))
              if any(line.startswith(f"from {module} ") for line in imports)]
    return ", ".join(names[:-1]) + " and " + names[-1]


def _intro(pipeline: dict, run: dict, imports: set[str]) -> str:
    name = pipeline["project"].get("name", "Project")
    scores = (run.get("metrics") or {}).get("validation")
    shown = ", ".join(f"{k} {v:.4g}" for k, v in (scores or {}).items() if isinstance(v, (int, float)))
    return (f"# {name}\n\nGenerated from a Tabular Studio pipeline. It uses {_libraries(imports)} only. "
            f"Seed {pipeline['project']['seed']}." + (f" Validation scores in the app: {shown}." if shown else ""))


def to_script(pipeline: dict, run: dict | None = None) -> str:
    writer = Writer(pipeline, run)
    sections = writer.build()
    intro = _intro(pipeline, run or {}, writer.imports).replace("# ", "", 1).splitlines()
    out = ['"""' + intro[0] + "\n\n" + "\n".join(intro[2:]) + '\n"""', ""]
    for s in sections:
        out.append(f"# --- {s.title} " + "-" * max(4, 70 - len(s.title)))
        if s.note:
            out.append(f"# {s.note}")
        out.append(s.code)
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def to_notebook(pipeline: dict, run: dict | None = None) -> str:
    writer = Writer(pipeline, run)
    sections = writer.build()

    def cell(kind: str, source: str) -> dict:
        lines = source.splitlines(keepends=True)
        base: dict[str, Any] = {"cell_type": kind, "metadata": {}, "source": lines}
        if kind == "code":
            base.update(execution_count=None, outputs=[])
        return base

    cells = [cell("markdown", _intro(pipeline, run or {}, writer.imports))]
    for s in sections:
        cells.append(cell("markdown", f"## {s.title}\n\n{s.note}" if s.note else f"## {s.title}"))
        cells.append(cell("code", s.code))
    notebook = {
        "cells": cells,
        "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}},
        "nbformat": 4,
        "nbformat_minor": 5,
    }
    return json.dumps(notebook, indent=1) + "\n"
