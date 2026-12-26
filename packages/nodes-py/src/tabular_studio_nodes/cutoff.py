"""The cut-off of a two-class model: how high a row must score before it is called the second class.

A model has a cut-off of its own (a probability of one half, or a distance of zero), and that is
what `predict` uses until another one is chosen. The second class, in sorted order, is the positive
one. Nothing here reads the test rows: a cut-off is chosen on validation rows.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import numpy as np
import pandas as pd

#: Where a model draws the line by itself, for each kind of score.
OWN = {"probability": 0.5, "score": 0.0}


def score_kind(model: Any) -> str:
    """Whether the model's scores are probabilities, or distances on a scale of its own."""
    return "probability" if hasattr(model.estimator, "predict_proba") else "score"


def second_class(scores: np.ndarray) -> np.ndarray:
    """The second class's score for each row. Some models give a column for each class, others one number."""
    return scores[:, 1] if scores.ndim == 2 else scores


def positive_scores(model: Any, frame: pd.DataFrame) -> np.ndarray | None:
    """How strongly each row points to the second class. None unless there are two classes and scores.

    Always 64-bit: XGBoost and LightGBM can give 32-bit numbers, and comparing those with a cut-off
    would round the cut-off, so a row on the line could fall on another side than on the page."""
    if model.classes is None or len(model.classes) != 2:
        return None
    scores = model.scores(frame)
    if scores is None:
        return None
    return second_class(np.asarray(scores, dtype="float64"))


def with_cutoff(model: Any, cutoff: float | None) -> Any:
    """The same model answering at a chosen cut-off. Without one, the model as it is."""
    if cutoff is None:
        return model
    if model.classes is None or len(model.classes) != 2:
        raise ValueError("E_INVALID_PARAM: a cut-off needs a model that tells two classes apart")
    return replace(model, cutoff=float(cutoff))


def rows_to_count(model: Any, truth: pd.Series, scores: np.ndarray | None) -> dict[str, Any] | None:
    """What the page needs to count right and wrong calls at any cut-off, without asking again.

    None when the rows cannot tell cut-offs apart: no scores, one class only, or a class the model never saw."""
    if scores is None or not np.isfinite(scores).all() or set(truth) != set(model.classes):
        return None
    kind = score_kind(model)
    return {
        "kind": kind,
        "own": OWN[kind],
        "positive": str(model.classes[1]),
        "scores": scores.tolist(),
        "truth": (truth.to_numpy() == model.classes[1]).astype(int).tolist(),
    }


# --- the exported code --------------------------------------------------------------------------
SCRIPT_HELPER = '''CUTOFF = @value@  # a @kind@ above this is called @positive@


def answers_at(model, frame, cutoff):
    """The class of each row, when the line is drawn at a chosen cut-off."""
    x = frame[FEATURES]
    scores = model.predict_proba(x)[:, 1] if hasattr(model, "predict_proba") else model.decision_function(x)
    return encoder.classes_[(np.asarray(scores, dtype="float64") > cutoff).astype(int)]'''

SCRIPT_SCORES = 'print("Scores at the cut-off", json.dumps(evaluate(model, parts["validation"], cutoff=CUTOFF)))'


def card_lines(cutoff: dict[str, Any]) -> list[str]:
    """What the model card says about a chosen cut-off."""
    return [f"This model calls a row **{cutoff['positive']}** when its {cutoff['kind']} for that class is above **{cutoff['value']:.4g}**. "
            f"Its own cut-off is {OWN[cutoff['kind']]:.4g}; this one was chosen on the validation rows.", ""]
