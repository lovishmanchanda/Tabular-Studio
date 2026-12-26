"""A step written by the user: Python code that changes the table.

The code runs in the engine, which in the browser is Python inside WebAssembly with no network of
its own, so it can only see the tables it is handed. Three modes keep it from leaking test rows:

* ``each``  - ``transform(df)`` is applied to every part (training, validation, test, and new rows)
  separately. It learns nothing, because it only ever sees one part at a time.
* ``train`` - ``transform(df)`` is applied to the training rows only (adding or removing rows, for
  example oversampling). The other parts and new rows pass through unchanged.
* ``learn`` - ``fit(train)`` sees the training rows only and returns what it learned;
  ``transform(df, state)`` then applies it to every part.

The code can use ``pd`` (pandas), ``np`` (numpy), ``TARGET`` (the name of the target column, or None)
and ``SEED`` without importing them, and can import anything else the engine has.
"""

from __future__ import annotations

import pickle
import sys
import time
import traceback
from contextlib import contextmanager
from typing import Any

import numpy as np
import pandas as pd

FILENAME = "<your code>"
MODES = ("each", "train", "learn")
ROW_MARK = "__tabular_studio_row__"


class CustomCodeError(ValueError):
    """The user's code failed, with a message that points at the line."""


class TookTooLong(Exception):
    """Raised inside the user's code when it has run past its time limit."""


_TOOL = 3  # a free id for sys.monitoring (0, 1, 2 and 5 are taken by debuggers, coverage and profilers)


@contextmanager
def time_limit(seconds: float | None):
    """Stops the user's own Python after `seconds`: a check runs at every loop turn and function start.
    A single long call into a compiled library (numpy, scikit-learn) cannot be interrupted until it returns."""
    monitoring = getattr(sys, "monitoring", None)
    if not seconds or monitoring is None:
        yield
        return
    end = time.monotonic() + float(seconds)

    def check(*_: Any) -> None:
        if time.monotonic() > end:
            # Switch the checks off first: the clean-up code that runs while this exception travels
            # up is Python too, and would be stopped by its own checks.
            monitoring.set_events(_TOOL, 0)
            raise TookTooLong()

    try:
        monitoring.use_tool_id(_TOOL, "tabular-studio-code-limit")
    except ValueError:  # the id is in use (a nested call): the outer limit already applies
        yield
        return
    try:
        monitoring.register_callback(_TOOL, monitoring.events.JUMP, check)
        monitoring.register_callback(_TOOL, monitoring.events.PY_START, check)
        monitoring.set_events(_TOOL, monitoring.events.JUMP | monitoring.events.PY_START)
        yield
    finally:
        monitoring.set_events(_TOOL, 0)
        monitoring.register_callback(_TOOL, monitoring.events.JUMP, None)
        monitoring.register_callback(_TOOL, monitoring.events.PY_START, None)
        monitoring.free_tool_id(_TOOL)


def _explain(error: BaseException, code: str, where: str, limit: float | None = None) -> CustomCodeError:
    if isinstance(error, TookTooLong):
        return CustomCodeError(f"E_CUSTOM_CODE: your code ran longer than {limit:g} seconds in {where} and was stopped. Look for a loop that never ends, or work on fewer rows")
    line = None
    for frame in traceback.extract_tb(error.__traceback__):
        if frame.filename == FILENAME:
            line = frame.lineno
    lines = code.splitlines()
    shown = f" on line {line} ({lines[line - 1].strip()[:80]})" if line and 0 < line <= len(lines) else ""
    if isinstance(error, SyntaxError) and error.lineno:
        shown = f" on line {error.lineno}"
    return CustomCodeError(f"E_CUSTOM_CODE: your code failed in {where}{shown}: {type(error).__name__}: {error}")


class CustomStep:
    """Compiles the code on first use, so only the code and what it learned are saved with a model."""

    def __init__(self, code: str, mode: str, target: str | None, seed: int, limit: float | None = 120):
        if mode not in MODES:
            raise ValueError(f"E_CUSTOM_CODE: the mode must be one of {', '.join(MODES)}")
        if not isinstance(code, str) or not code.strip():
            raise ValueError("E_CUSTOM_CODE: there is no code yet. Write a function called transform")
        self.code, self.mode, self.target, self.seed, self.limit = code, mode, target, seed, limit
        self.state: Any = None
        #: rows this step added to the training part (oversampling). Cross-validation must not run on such a table.
        self.rows_added = 0
        self._functions: dict[str, Any] | None = None

    # the compiled functions are rebuilt from the code, never saved
    def __getstate__(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if k != "_functions"}

    def __setstate__(self, value: dict[str, Any]) -> None:
        self.__dict__.update(value)
        self._functions = None

    def _load(self) -> dict[str, Any]:
        if self._functions is None:
            namespace: dict[str, Any] = {"pd": pd, "np": np, "TARGET": self.target, "SEED": self.seed, "__name__": "tabular_studio_custom"}
            try:
                with time_limit(self.limit):
                    exec(compile(self.code, FILENAME, "exec"), namespace)
            except Exception as error:  # noqa: BLE001 - the user's code may fail in any way
                raise _explain(error, self.code, "its first run (while reading it)", self.limit) from None
            needed = ("fit", "transform") if self.mode == "learn" else ("transform",)
            missing = [n for n in needed if not callable(namespace.get(n))]
            if missing:
                raise CustomCodeError(f"E_CUSTOM_CODE: this mode needs {' and '.join('a function called ' + n for n in missing)}")
            self._functions = namespace
        return self._functions

    def _call(self, name: str, *args: Any) -> Any:
        function = self._load()[name]
        try:
            with time_limit(self.limit):
                return function(*args)
        except CustomCodeError:
            raise
        except Exception as error:  # noqa: BLE001
            raise _explain(error, self.code, name, self.limit) from None

    # --- the same shape as the other learned steps ---------------------------------------------
    def fit(self, train: pd.DataFrame) -> "CustomStep":
        if self.mode == "learn":
            self.state = self._call("fit", train.copy())
            try:
                pickle.dumps(self.state)
            except Exception:  # noqa: BLE001
                raise CustomCodeError(
                    "E_CUSTOM_CODE: what fit returns must be something that can be saved (numbers, text, lists, dicts, arrays, tables or scikit-learn objects), not a function or an open file"
                ) from None
        return self

    def transform(self, frame: pd.DataFrame, part: str) -> pd.DataFrame:
        if self.mode == "train" and part != "train":
            return frame
        copy = frame.copy()
        out = self._call("transform", copy, self.state) if self.mode == "learn" else self._call("transform", copy)
        return self._checked(frame, out, part)

    def places(self, before: pd.DataFrame, after: pd.DataFrame) -> np.ndarray:
        """Where each row of `after`, this step's result for `before`, stood in `before`, counted from 0.

        The code runs once more on the same rows with a number for each in an extra column. If every
        number comes back as it was, they tell how the rows moved. If not, the index tells, if it was
        kept. If neither does, the rows are taken to be where they were."""
        here = np.arange(len(before))
        if len(before) < 2 or self.mode == "train":
            return here
        first = 10 ** len(str(len(before)))  # high, so that no ranking or labelling of the rows looks like these numbers
        try:
            marked = self.transform(before.assign(**{ROW_MARK: here + first}), "predict")
            if marked.index.equals(after.index) and np.array_equal(np.sort(marked[ROW_MARK]), here + first):
                return marked[ROW_MARK].to_numpy(dtype=int) - first
        except Exception:  # noqa: BLE001 - the extra column may be too much for the code
            pass
        if before.index.is_unique and after.index.name == before.index.name:
            found = before.index.get_indexer(after.index)
            if np.array_equal(np.sort(found), here):
                return found
        return here

    def _checked(self, before: pd.DataFrame, after: Any, part: str) -> pd.DataFrame:
        if not isinstance(after, pd.DataFrame):
            raise CustomCodeError(f"E_CUSTOM_CODE: transform must return a table (a pandas DataFrame), but it returned {type(after).__name__}. Did you forget to return df?")
        if after.columns.duplicated().any():
            raise CustomCodeError(f"E_CUSTOM_CODE: transform returned a column name more than once: {sorted(set(after.columns[after.columns.duplicated()]))[:3]}")
        if self.mode != "train" and len(after) != len(before):
            raise CustomCodeError(
                f"E_CUSTOM_CODE: transform changed the number of rows ({len(before)} to {len(after)}). This mode must keep every row; to add or remove rows, use the mode that changes the training rows only"
            )
        if self.target and self.target in before.columns and self.target not in after.columns:
            raise CustomCodeError(f"E_CUSTOM_CODE: transform removed the target column '{self.target}'")
        if self.mode == "train" and set(after.columns) != set(before.columns):
            raise CustomCodeError("E_CUSTOM_CODE: this mode changes the training rows only, so it must keep the same columns (the validation and test rows would not have the new ones)")
        if self.mode == "train" and part == "train":
            self.rows_added = max(getattr(self, "rows_added", 0), len(after) - len(before))
        return after.reset_index(drop=True) if self.mode == "train" else after
