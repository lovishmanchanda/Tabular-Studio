"""A small stateful layer for the interactive app: open a file, profile it, run the early steps.

The browser engine and the local companion both call these functions. They take and return JSON
text, so the same calls work across the worker boundary.
"""

from __future__ import annotations

import io
import json
import time
from typing import Any, Callable

import pandas as pd

import base64

from . import steps_data
from .apply import dropped_columns, predictions, prepare_new, prepare_rows, read_new_file, required_columns, row_frame
from .bundle import build_bundle, versions
from .cache import NodeCache
from .codegen import to_notebook, to_script
from .context import Cancelled, Ctx, Data
from .cutoff import with_cutoff
from .explain import _plain, _rows, class_recall, explain, interval, split_rows
from .modelcard import data_quality, describe_steps, limits, model_card
from .profile import profile
from .registry import resolve_params
from .runner import run_pipeline
from .spreadsheet import is_spreadsheet, settle  # noqa: F401 - the worker asks is_spreadsheet before it opens a file

_frame: pd.DataFrame | None = None
_cache = NodeCache()


def _dump(value: Any) -> str:
    return json.dumps(value, allow_nan=False)


def _as_file(source: Any) -> Any:
    return io.BytesIO(source) if isinstance(source, (bytes, bytearray)) else source


def open_file(source: Any, settings_json: str = "{}") -> str:
    """Read a data file (path or bytes) with the given load settings.

    Returns its profile, the settings it was read with (for a spreadsheet, the sheet and the row its
    names are on are worked out when they are not given) and the sheets it has.
    """
    global _frame
    _cache.clear()
    source = _as_file(source)
    settings, sheets = settle(source, json.loads(settings_json))
    _frame = steps_data.load_csv(source, steps_data.load_params(settings))
    _runs.clear()  # they were trained on the file that was open before
    return _dump({"profile": profile(_frame), "settings": settings, "sheets": sheets})


def profile_current(target: str | None = None) -> str:
    return _dump(profile(_require(), target))


def _require() -> pd.DataFrame:
    if _frame is None:
        raise ValueError("No file is open")
    return _frame


def _row_counts(data: Data) -> dict[str, int]:
    return {name: len(part) for name, part in data.parts.items()}


def run_early(pipeline_json: str, hashes_json: str = "{}") -> str:
    """Run a pipeline of data and preparation steps on the open file.

    `hashes_json` maps each step id to its hash. Steps whose result is cached under that hash are
    loaded instead of run. Returns the number of rows in each part, the profile of the training
    rows right after the split (the profile every later suggestion must use, so that no
    statistic includes the test rows), and the profile of the training rows as they leave the
    last step (what the model would see).
    """
    pipeline = json.loads(pipeline_json)
    hashes = json.loads(hashes_json)
    order = [n["id"] for n in pipeline["nodes"]]
    split_ids = [n["id"] for n in pipeline["nodes"] if n["type"] == "split"]
    leaves = {n["id"] for n in pipeline["nodes"]} - {i for n in pipeline["nodes"] for i in n.get("inputs", [])}
    result = run_pipeline(
        pipeline, _require(), hashes=hashes, cache=_cache, want=leaves | set(split_ids)
    )
    last = order[-1]
    final = result.outputs[last]
    target = result.ctx.target
    out: dict[str, Any] = {"rows": _row_counts(final)}
    if final.is_split:
        out["trainProfile"] = profile(result.outputs[split_ids[0]].parts["train"], target)
        if last != split_ids[0]:
            out["outputProfile"] = profile(final.parts["train"], target)
    else:
        out["profile"] = profile(final.parts["all"], target)
    out["ran"] = {"executed": result.executed, "reused": result.reused}
    out["cache"] = {"entries": _cache.stats.entries, "megabytes": round(_cache.stats.bytes / 1e6, 2), "format": _cache.format}
    return _dump(out)


def reset() -> None:
    global _frame
    _frame = None
    _cache.clear()
    _runs.clear()


# --- training runs -----------------------------------------------------------------------------
#: Events the user can lose without harm when the screen is busy (docs/design/training-events.md).
DROPPABLE = {"batch_end", "weights_snapshot", "activation_sample", "sample_rows", "heartbeat"}
_cancel_flag: Any = None
#: Trained runs kept in memory for explaining, testing, predicting and exporting: the newest few.
_runs: dict[str, dict[str, Any]] = {}
KEEP_RUNS = 3


def set_cancel_flag(flag: Any) -> None:
    """A shared integer the page sets to 1 to stop the run at the next step boundary."""
    global _cancel_flag
    _cancel_flag = flag


def _is_cancelled() -> bool:
    return _cancel_flag is not None and int(_cancel_flag[0]) == 1


def clear_cancel() -> None:
    if _cancel_flag is not None:
        _cancel_flag[0] = 0


class EventSink:
    """Wraps what the steps report in the common envelope and hands it on as JSON text."""

    def __init__(self, run_id: str, send: Callable[[str], None]) -> None:
        self.run_id, self.send, self.seq, self.started = run_id, send, 0, time.perf_counter()

    def __call__(self, event: str, data: dict) -> None:
        data = dict(data)
        self.seq += 1
        envelope = {
            "v": 1, "runId": self.run_id, "seq": self.seq, "t": round((time.perf_counter() - self.started) * 1000),
            "node": data.pop("node", None), "trial": None, "type": event, "source": data.pop("source", "live"), "data": data,
        }
        self.send(json.dumps(envelope, allow_nan=False))


def _explain(error: BaseException) -> dict[str, str]:
    """An error as a code, a plain message and one thing to do about it."""
    text = str(error).strip().splitlines()[0] if str(error).strip() else type(error).__name__
    code = "E_ENGINE"
    hint = "The details are in the log."
    if text.startswith("E_NAN_LOSS:"):
        code, text = "E_NAN_LOSS", text.split(":", 1)[1].strip()
        hint = "Lower the learning rate, or scale the number columns first."
    elif isinstance(error, MemoryError) or "out of memory" in text.lower():
        code, text = "E_OOM", "The browser ran out of memory."
        hint = "Use fewer rows or columns, or choose a lighter model."
    elif "not numbers yet" in text or "empty cells" in text:
        code, hint = "E_DATA_TYPE", "Go back to Missing values or Features and finish preparing the columns."
    elif "must be split" in text or "validation rows" in text:
        code, hint = "E_INVALID_PARAM", "Check the split: the validation share must be above 0 for this check."
    return {"code": code, "message": text, "hint": hint}


def run_train(pipeline_json: str, hashes_json: str, run_id: str, viz: str, send: Callable[[str], None]) -> str:
    """Run the whole pipeline to its last step, streaming events, and return the outcome as JSON.

    The prepared data comes from the cache when the steps before the model have not changed.
    """
    pipeline = json.loads(pipeline_json)
    hashes = json.loads(hashes_json)
    sink = EventSink(run_id, send)
    clear_cancel()
    nodes = [n["id"] for n in pipeline["nodes"]]
    leaves = set(nodes) - {i for n in pipeline["nodes"] for i in n.get("inputs", [])}
    started = time.perf_counter()
    sink("run_started", {"targetNode": nodes[-1], "nodes": nodes, "vizLevel": viz})

    def finish(status: str, **extra: Any) -> str:
        sink("run_finished", {"status": status, **({"error": extra["error"]} if "error" in extra else {})})
        return _dump({"status": status, "durationMs": round((time.perf_counter() - started) * 1000), **extra})

    try:
        result = run_pipeline(pipeline, _require(), emit=sink, cancelled=_is_cancelled, hashes=hashes, cache=_cache, want=leaves, viz=viz)
    except (Cancelled, KeyboardInterrupt):
        sink("node_failed", {"error": {"code": "E_CANCELLED", "message": "Stopped.", "hint": ""}})
        return finish("cancelled")
    except Exception as error:  # noqa: BLE001 - every failure is reported to the user, in words
        reason = _explain(error)
        sink("node_failed", {"error": reason})
        return finish("failed", error=reason)

    models = [n for n in result.order if n in result.ctx.models]
    model_id = models[-1] if models else None
    validate_id = next((n for n in reversed(result.order) if pipeline["nodes"][nodes.index(n)]["type"] == "validate"), None)
    record: dict[str, Any] = {"timings": result.timings, "ran": {"executed": result.executed, "reused": result.reused}}
    if model_id:
        trained = result.ctx.results[model_id]
        record.update(modelNode=model_id, algorithm=result.ctx.models[model_id].algorithm, fit=trained.get("fit"), train=trained.get("train"), rows=_row_counts(result.outputs[model_id]))
        _runs[run_id] = {"pipeline": pipeline, "fitted": dict(result.ctx.fitted), "model": result.ctx.models[model_id], "data": result.outputs[model_id], "tested": False}
        while len(_runs) > KEEP_RUNS:
            _runs.pop(next(iter(_runs)))
    if validate_id:
        check = result.ctx.results[validate_id]
        record.update(validation=check.get("validation"), method=check.get("method"), spread=check.get("spread"), folds=check.get("folds"))
    if model_id and result.ctx.task == "classification":
        validation_rows = result.outputs[model_id].parts["validation"]
        record["classRecall"] = class_recall(result.ctx.models[model_id], validation_rows, result.ctx)
    return finish("succeeded", **record)


# --- after training: explain, test, predict, export -----------------------------------------------
def tune_search(pipeline_json: str, hashes_json: str, config_json: str) -> str:
    """Tries many settings for the chosen model, scored by cross-validation on the training rows."""
    from .tune import search

    clear_cancel()
    pipeline = json.loads(pipeline_json)
    return _dump(search(pipeline, _require(), json.loads(config_json), cache=_cache, hashes=json.loads(hashes_json), cancelled=_is_cancelled))


def table_after(pipeline_json: str, hashes_json: str, node_id: str, part: str = "train", rows: int = 50) -> str:
    """The first rows of the table as it leaves one step, with what changed since the step before."""
    from .preview import describe

    pipeline = json.loads(pipeline_json)
    nodes = {n["id"]: n for n in pipeline["nodes"]}
    if node_id not in nodes:
        raise ValueError(f"E_INVALID_PARAM: there is no step {node_id!r}")
    node = nodes[node_id]
    previous = (node.get("inputs") or [None])[0]
    want = {node_id} | ({previous} if previous else set())
    result = run_pipeline(pipeline, _require(), hashes=json.loads(hashes_json), cache=_cache, want=want, cancelled=_is_cancelled, viz="off")
    before = result.outputs[previous].parts if previous in result.outputs else None
    return _dump(describe(node, result.outputs[node_id].parts, before, part, max(1, min(int(rows), 200)), 60))


def chart_data(pipeline_json: str, hashes_json: str, node_id: str, config_json: str) -> str:
    """Points and summaries for the Explore charts, from the training rows as they leave one step."""
    from .charts import chart

    pipeline = json.loads(pipeline_json)
    nodes = {n["id"]: n for n in pipeline["nodes"]}
    if node_id not in nodes:
        raise ValueError(f"E_INVALID_PARAM: there is no step {node_id!r}")
    result = run_pipeline(pipeline, _require(), hashes=json.loads(hashes_json), cache=_cache, want={node_id}, cancelled=_is_cancelled, viz="off")
    parts = result.outputs[node_id].parts
    frame = parts["train"] if "train" in parts else parts["all"]
    return _dump(chart(frame, json.loads(config_json), int((pipeline.get("project") or {}).get("seed", 0) or 0)))


def has_run(run_id: str) -> bool:
    """Whether this run's model is still in memory. After a reload it is not, and the page trains it again."""
    return run_id in _runs


def _run(run_id: str) -> dict[str, Any]:
    if run_id not in _runs:
        raise ValueError("E_RUN_NOT_LOADED: this model is not in memory. Train it again first")
    return _runs[run_id]


def explain_run(run_id: str) -> str:
    """Importance, errors and the worst-predicted rows, on validation rows, and the columns the model needs."""
    held = _run(run_id)
    ctx = Ctx.from_pipeline(held["pipeline"], cancelled=_is_cancelled)
    original = None
    try:
        rows = _scored_rows(held)
        if rows is not None:
            original = _require().iloc[rows].drop(columns=list(dropped_columns(held["pipeline"])))
    except Exception:  # noqa: BLE001 - the original values are a convenience; the explanation does not depend on them
        pass
    found = explain(held["model"], held["data"], ctx, _is_cancelled, original, _first_row(held["pipeline"]))
    return _dump({**found, "needs": required_columns(held["pipeline"])})


def _file_rows(held: dict[str, Any]) -> dict[str, Any]:
    """Which rows of the file are in each part of a run, worked out once."""
    if "rows" not in held:
        held["rows"] = split_rows(held["pipeline"], _require())
    return held["rows"]


def _scored_rows(held: dict[str, Any]) -> Any:
    """The rows of the file the explanations are measured on, in the order of that part. Worked out once.

    None when they cannot be told: the training rows, used when no others were kept back, may have been
    changed by a step that new rows skip."""
    if "scored" not in held:
        partition, frame = _rows(held["data"])
        rows = _file_rows(held)[partition]
        again, places = prepare_rows(held["pipeline"], held["fitted"], _require().iloc[rows])
        target = Ctx.from_pipeline(held["pipeline"]).target
        expected, found = (f[target].reset_index(drop=True).astype(object) for f in (frame, again))
        held["scored"] = rows[places] if found.equals(expected) else None
    return held["scored"]


def _first_row(pipeline: dict) -> int:
    """The line of the file the first row of data is on, counted as a spreadsheet does."""
    load = resolve_params(pipeline["nodes"][0])
    return 1 + bool(load["header"]) + (load["skipRows"] or 0)


def explain_answer(run_id: str, about_json: str) -> str:
    """How far each column pushed the answer for one row: a validation row of the file, by its place
    in it (`{"row": 12}`), or values typed into the form (`{"values": {...}, "cutoff": 0.3}`, with the
    chosen cut-off if there is one, so that the answer explained is the answer that was given)."""
    from .attribution import answer_of, pushes

    held = _run(run_id)
    pipeline, about = held["pipeline"], json.loads(about_json)
    model = with_cutoff(held["model"], about.get("cutoff"))
    if "values" in about:
        row = row_frame(pipeline, about["values"], _require())
    else:
        rows = _scored_rows(held)
        if rows is None:
            raise ValueError("E_INVALID_PARAM: the training rows were changed after the split, so this one cannot be found in the file")
        if about["row"] not in rows:
            raise ValueError("E_INVALID_PARAM: only rows the scores on this screen come from can be explained")
        row = _require().iloc[[about["row"]]].reset_index(drop=True)
    columns = required_columns(pipeline)

    def prepared(frame: pd.DataFrame) -> pd.DataFrame:
        return prepare_new(pipeline, held["fitted"], frame)

    predicted = model.predict(prepared(row))[0]
    kind, answer = answer_of(model, predicted)
    found = pushes(lambda frame: answer(prepared(frame)), row, _require().iloc[_file_rows(held)["train"]], columns, pipeline["project"]["seed"])
    listed = [{"column": c, "value": _plain(row[c].iloc[0]), "push": float(p), "unsure": float(u)} for c, p, u in zip(columns, found["push"], found["unsure"])]
    return _dump({
        "kind": kind, "answer": found["answer"], "usual": found["usual"],
        "predicted": _plain(predicted), "columns": sorted(listed, key=lambda c: -abs(c["push"])),
    })


def test_run(run_id: str, metrics_json: str = "[]", unlock_reason: str = "", cutoff_json: str = "null") -> str:
    """Scores the model on the test rows, at the chosen cut-off if there is one. Once per model: a
    second look needs a written reason, which the page keeps in the run's record
    (docs/design/wizard-screens.md, screen 13)."""
    from .steps_model import DEFAULT_METRICS, compute_metrics

    held = _run(run_id)
    if held["tested"] and not unlock_reason.strip():
        raise ValueError("E_TEST_USED: the test set was already used for this model. Unlocking it again needs a written reason")
    model = with_cutoff(held["model"], json.loads(cutoff_json))
    ctx = Ctx.from_pipeline(held["pipeline"])
    frame = held["data"].parts["test"]
    if len(frame) == 0:
        raise ValueError("E_INVALID_PARAM: the split left no test rows")
    names = json.loads(metrics_json) or DEFAULT_METRICS[ctx.task]
    primary = held["pipeline"]["task"].get("primaryMetric") or names[0]
    held["tested"] = True
    return _dump({"test": compute_metrics(model, frame, names, ctx), "rows": len(frame), "interval": interval(model, frame, ctx, primary), "metric": primary})


def predict_file(run_id: str, source: Any, cutoff_json: str = "null") -> str:
    """Predicts for every row of a new file. Returns the rows as CSV text with the answers added."""
    held = _run(run_id)
    raw = read_new_file(held["pipeline"], _as_file(source))
    prepared = prepare_new(held["pipeline"], held["fitted"], raw)
    answers = predictions(with_cutoff(held["model"], json.loads(cutoff_json)), prepared)
    result = pd.concat([raw.reset_index(drop=True), answers.reset_index(drop=True)], axis=1)
    return _dump({"rows": len(result), "columns": list(answers.columns), "csv": result.to_csv(index=False), "preview": json.loads(result.head(20).to_json(orient="records", date_format="iso"))})


def predict_row(run_id: str, values_json: str, cutoff_json: str = "null") -> str:
    """One answer for one row of values typed into a form."""
    held = _run(run_id)
    raw = row_frame(held["pipeline"], json.loads(values_json), _require())
    prepared = prepare_new(held["pipeline"], held["fitted"], raw)
    answers = predictions(with_cutoff(held["model"], json.loads(cutoff_json)), prepared)
    row = answers.iloc[0]
    detail = {c: float(row[c]) for c in answers.columns if c != "prediction"}
    value = row["prediction"]
    value = value.item() if hasattr(value, "item") else value
    return _dump({"prediction": str(value) if isinstance(value, bool) else value, "scores": detail})  # True, as in the file, not true


def _quality(pipeline: dict) -> dict[str, Any] | None:
    if _frame is None:
        return None
    # The values of a number target belong to single rows. Only the names of classes may be shown.
    classes = next((c["name"] for c in pipeline["dataset"]["columns"] if c["role"] == "target"), None) if pipeline["task"]["type"] == "classification" else None
    return data_quality(_frame, classes)


def run_facts(run_id: str, run_json: str) -> str:
    """What the report says about a trained run, in the words of its model card."""
    held = _run(run_id)
    pipeline, rows = held["pipeline"], _row_counts(held["data"])
    return _dump({
        "rows": rows,
        "steps": describe_steps(pipeline),
        "limits": limits(pipeline, json.loads(run_json), _quality(pipeline), rows),
        "libraries": versions(),
    })


def export_text(pipeline_json: str, run_json: str, formats_json: str) -> str:
    """The files that need no trained model in memory: the script, the notebook and the model card."""
    pipeline, run = json.loads(pipeline_json), json.loads(run_json)
    formats = json.loads(formats_json)
    base = run.get("fileName") or "model"
    files: list[dict[str, str]] = []
    if "script" in formats:
        files.append({"name": f"{base}.py", "mime": "text/x-python", "encoding": "text", "content": to_script(pipeline, run)})
    if "notebook" in formats:
        files.append({"name": f"{base}.ipynb", "mime": "application/x-ipynb+json", "encoding": "text", "content": to_notebook(pipeline, run)})
    if "card" in formats:
        files.append({"name": f"{base}-model-card.md", "mime": "text/markdown", "encoding": "text",
                      "content": model_card(pipeline, run, _quality(pipeline), run.get("rows"), versions())})
    return _dump({"files": files})


def export_bundle(run_id: str, run_json: str) -> str:
    held = _run(run_id)
    run = json.loads(run_json)
    base = run.get("fileName") or "model"
    card = model_card(held["pipeline"], run, _quality(held["pipeline"]), _row_counts(held["data"]), versions())
    target = next((c["name"] for c in held["pipeline"]["dataset"]["columns"] if c["role"] == "target"), None)
    model = with_cutoff(held["model"], (run.get("cutoff") or {}).get("value"))
    blob = build_bundle(held["pipeline"], held["fitted"], model, card, run.get("name") or base, target)
    return _dump({"files": [{"name": f"{base}-bundle.zip", "mime": "application/zip", "encoding": "base64", "content": base64.b64encode(blob).decode("ascii")}]})


# --- saving the result cache between visits ---------------------------------------------------------
def cache_keys() -> str:
    return _dump(_cache.keys())


def cache_export(key: str) -> bytes | None:
    return _cache.export(key)


def cache_import(key: str, blob: bytes) -> bool:
    return _cache.load(key, bytes(blob))
