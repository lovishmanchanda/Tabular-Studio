"""Search for good model settings: try many combinations, score each with cross-validation on the
training rows only, and report them ranked. The validation and test rows are never used, so the
score a chosen setting later gets on the validation rows is still an honest one."""

from __future__ import annotations

import itertools
import math
import time
from typing import Any

import numpy as np
import pandas as pd
from sklearn.model_selection import KFold, StratifiedKFold
from sklearn.preprocessing import LabelEncoder

from .context import Ctx
from .registry import load_registry, resolve_params
from .runner import run_pipeline
from .steps_model import CLUSTERING, DEFAULT_METRICS, FittedModel, _numeric_features, _xy, build_estimator, compute_metrics, fit_round, need_answers, rounds

LOWER_IS_BETTER = {"rmse", "mae", "mape", "log_loss", "davies_bouldin"}
MAX_TRIALS = 200


def default_space(algorithm: str, task: str) -> dict[str, dict[str, Any]]:
    """The ranges the registry suggests for this model's settings (the ones marked for tuning)."""
    spec = load_registry()["algorithms"][algorithm]
    space: dict[str, dict[str, Any]] = {}
    for name, param in spec["params"].items():
        if "tune" in param:
            space[name] = {"type": param["type"], "range": param["tune"]["range"], "scale": param["tune"].get("scale", "linear")}
    return space


def _round(value: float, kind: str) -> Any:
    return int(round(value)) if kind == "int" else float(float(f"{value:.6g}"))


def _grid_values(entry: dict[str, Any], points: int) -> list[Any]:
    lo, hi = entry["range"]
    if "values" in entry:
        return list(entry["values"])
    if entry.get("scale") == "log":
        raw = np.geomspace(lo, hi, points)
    else:
        raw = np.linspace(lo, hi, points)
    values = [_round(v, entry.get("type", "float")) for v in raw]
    return list(dict.fromkeys(values))  # drop repeats made by rounding whole numbers


def candidates(space: dict[str, dict[str, Any]], method: str, trials: int, seed: int) -> list[dict[str, Any]]:
    """The settings to try. `grid` tries evenly spaced values of each setting (as many points as the
    trial budget allows); `random` draws each setting from its range."""
    if not space:
        raise ValueError("tune: there is nothing to search. Choose at least one setting and a range")
    rng = np.random.default_rng(seed)
    names = list(space)
    if method == "grid":
        points = max(2, int(math.floor(trials ** (1 / len(names)))))
        combos = [dict(zip(names, c)) for c in itertools.product(*[_grid_values(space[n], points) for n in names])]
        if len(combos) > trials:
            keep = np.sort(rng.choice(len(combos), size=trials, replace=False))
            combos = [combos[i] for i in keep]
        return combos
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for _ in range(trials * 20):
        pick: dict[str, Any] = {}
        for n in names:
            entry = space[n]
            if "values" in entry:
                pick[n] = entry["values"][int(rng.integers(len(entry["values"])))]
                continue
            lo, hi = entry["range"]
            value = math.exp(rng.uniform(math.log(lo), math.log(hi))) if entry.get("scale") == "log" else rng.uniform(lo, hi)
            pick[n] = _round(value, entry.get("type", "float"))
        key = repr(sorted(pick.items()))
        if key not in seen:
            seen.add(key)
            out.append(pick)
        if len(out) == trials:
            break
    return out


def _encode(settings: dict[str, Any], space: dict[str, dict[str, Any]]) -> np.ndarray:
    """Settings as a point in the unit cube, so a model can compare them. Log-scaled settings use their logarithm."""
    out = []
    for name, entry in space.items():
        value = settings[name]
        if "values" in entry:
            out.append(entry["values"].index(value) / max(1, len(entry["values"]) - 1))
            continue
        lo, hi = entry["range"]
        if entry.get("scale") == "log":
            out.append((math.log(value) - math.log(lo)) / (math.log(hi) - math.log(lo)))
        else:
            out.append((value - lo) / (hi - lo))
    return np.clip(np.array(out, dtype=float), 0, 1)


def _decode(point: np.ndarray, space: dict[str, dict[str, Any]]) -> dict[str, Any]:
    settings: dict[str, Any] = {}
    for u, (name, entry) in zip(point, space.items()):
        if "values" in entry:
            settings[name] = entry["values"][int(round(u * (len(entry["values"]) - 1)))]
            continue
        lo, hi = entry["range"]
        value = math.exp(math.log(lo) + u * (math.log(hi) - math.log(lo))) if entry.get("scale") == "log" else lo + u * (hi - lo)
        settings[name] = _round(value, entry.get("type", "float"))
    return settings


def propose(history: list[tuple[dict[str, Any], float]], space: dict[str, dict[str, Any]], rng: np.random.Generator, seed: int, tried: set[str]) -> dict[str, Any]:
    """The next settings to try, chosen where a Gaussian process fitted to the scores so far expects the
    most improvement (expected improvement, minimising the loss). Falls back to a random draw when
    there is too little to learn from or the pick has been tried."""
    from scipy.stats import norm
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.gaussian_process.kernels import ConstantKernel, Matern

    d = len(space)

    def fresh(points: np.ndarray) -> dict[str, Any] | None:
        for p in points:
            s = _decode(p, space)
            if repr(sorted(s.items())) not in tried:
                return s
        return None

    if len(history) >= 3:
        x = np.array([_encode(s, space) for s, _ in history])
        y = np.array([loss for _, loss in history])
        gp = GaussianProcessRegressor(ConstantKernel(1.0) * Matern(nu=2.5, length_scale=np.ones(d) * 0.3), normalize_y=True, alpha=1e-6, n_restarts_optimizer=2, random_state=seed)
        try:
            gp.fit(x, y)
            candidates_ = rng.random((600, d))
            mean, spread = gp.predict(candidates_, return_std=True)
            best = y.min()
            z = (best - mean) / np.maximum(spread, 1e-9)
            gain = (best - mean) * norm.cdf(z) + spread * norm.pdf(z)
            chosen = fresh(candidates_[np.argsort(-gain)])
            if chosen is not None:
                return chosen
        except Exception:  # noqa: BLE001 - a poor fit must never stop the search; fall through to a random draw
            pass
    return fresh(rng.random((200, d))) or _decode(rng.random(d), space)


def search(pipeline: dict, source: pd.DataFrame, config: dict[str, Any], *, cache: Any, hashes: dict[str, str], cancelled: Any) -> dict[str, Any]:
    nodes = pipeline["nodes"]
    model_node = next((n for n in nodes if n["type"] == "model"), None)
    if model_node is None:
        raise ValueError("tune: choose a model first")
    task = pipeline["task"]["type"]
    if task not in ("regression", "classification"):
        raise ValueError("tune: searching settings is available for regression and classification")
    base = resolve_params(model_node, task)
    algorithm = base["algorithm"]
    if algorithm in CLUSTERING:
        raise ValueError("tune: searching settings is not available for grouping methods")
    metric = pipeline["task"].get("primaryMetric") or DEFAULT_METRICS[task][0]
    method = config.get("method", "random")
    if method not in ("grid", "random", "bayesian"):
        raise ValueError("tune: choose grid, random or Bayesian search")
    trials = max(1, min(MAX_TRIALS, int(config.get("nTrials", 20))))
    folds = max(2, min(10, int(config.get("folds", 3))))
    limit = config.get("timeLimitSeconds")

    space = config.get("space") or default_space(algorithm, task)
    space = {k: v for k, v in space.items() if k in load_registry()["algorithms"][algorithm]["params"]}

    upstream = model_node.get("inputs", [None])[0]
    result = run_pipeline(pipeline, source, hashes=hashes, cache=cache, want={upstream}, cancelled=cancelled, viz="off")
    data = result.outputs[upstream]
    ctx = result.ctx
    if not data.is_split:
        raise ValueError("tune: the data must be split first")
    train = data.parts["train"]
    columns = _numeric_features(train, ctx, algorithm)
    need_answers(data, ctx)
    x, y = _xy(train, columns, ctx)
    encoder = LabelEncoder().fit(y) if task == "classification" else None
    target = pd.Series(encoder.transform(y), index=y.index) if encoder is not None else y
    splitter = (
        StratifiedKFold(folds, shuffle=True, random_state=ctx.seed) if task == "classification"
        else KFold(folds, shuffle=True, random_state=ctx.seed)
    )
    splits = rounds(splitter, x, target)

    if not space:
        raise ValueError("tune: there is nothing to search. Choose at least one setting and a range")
    higher = metric not in LOWER_IS_BETTER
    planned = candidates(space, method, trials, ctx.seed) if method != "bayesian" else None
    rng = np.random.default_rng(ctx.seed)
    seen: set[str] = set()
    history: list[tuple[dict[str, Any], float]] = []
    starts = max(3, min(6, trials // 3))  # a few random tries first, so the model has something to learn from
    started = time.perf_counter()
    rows: list[dict[str, Any]] = []
    stopped = None
    for step in range(trials if planned is None else len(planned)):
        if planned is not None:
            settings = planned[step]
        elif step < starts:
            settings = _decode(rng.random(len(space)), space)
        else:
            settings = propose(history, space, rng, ctx.seed, seen)
        seen.add(repr(sorted(settings.items())))
        if limit and time.perf_counter() - started > float(limit):
            stopped = "time_limit"
            break
        if cancelled():
            stopped = "cancelled"
            break
        params = {**base, **settings}
        scores = []
        began = time.perf_counter()
        for fit_idx, test_idx in splits:
            estimator = build_estimator(algorithm, params, ctx, early_stopping=False)
            fit_round(estimator, x.iloc[fit_idx], target.iloc[fit_idx])
            held = FittedModel(algorithm, params, estimator, columns, task, encoder)
            value = compute_metrics(held, train.iloc[test_idx], [metric], ctx).get(metric)
            if value is not None:
                scores.append(value)
        if scores:
            history.append((settings, -float(np.mean(scores)) if higher else float(np.mean(scores))))
        rows.append({
            "settings": settings,
            "score": float(np.mean(scores)) if scores else None,
            "spread": float(np.std(scores)) if scores else None,
            "seconds": round(time.perf_counter() - began, 2),
        })
    ranked = sorted([r for r in rows if r["score"] is not None], key=lambda r: r["score"], reverse=higher)
    return {
        "algorithm": algorithm,
        "metric": metric,
        "higherIsBetter": higher,
        "method": method,
        "folds": folds,
        "trials": ranked + [r for r in rows if r["score"] is None],
        "tried": len(rows),
        "planned": trials if planned is None else len(planned),
        "stopped": stopped,
        "searched": list(space),
        "seconds": round(time.perf_counter() - started, 2),
    }
