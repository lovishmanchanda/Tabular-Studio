"""Why the model gave one row its answer: how far each column pushed it from the usual answer.

These are Shapley values, estimated by sampling. Take an ordinary training row and turn it into the
row being explained, one column at a time in a random order, noting how far the answer moves at each
change. Averaged over many ordinary rows and orders, that is each column's push. The pushes add up
exactly to the difference between this answer and the average answer of the ordinary rows.

Everything happens in the columns of the file. The mixed rows go through the same preparation as
new rows, so one method covers every model, and encoded or combined columns need no mapping back.
"""

from __future__ import annotations

from typing import Any, Callable

import numpy as np
import pandas as pd

from .cutoff import score_kind

#: Mixed rows to predict for one answer. More makes the pushes steadier and takes longer.
MIXED_ROWS = 6000
CHAINS = (20, 200)  # the fewest and the most ordinary rows to start from

Answer = Callable[[pd.DataFrame], np.ndarray]


def pushes(answer: Answer, row: pd.DataFrame, ordinary: pd.DataFrame, columns: list[str], seed: int) -> dict[str, Any]:
    """The push of each of `columns` on the answer for `row`, a frame of one row.

    `ordinary` holds training rows with the same columns. Columns that are not listed keep the value
    of `row`, so they never count.
    """
    rng = np.random.default_rng(seed)
    width = len(columns)
    pairs = int(np.clip(MIXED_ROWS // (width + 1), *CHAINS)) // 2
    # Each order is used backwards too: a column that came late in one comes early in the other.
    orders = np.array([rng.permutation(width) for _ in range(pairs)])
    orders = np.concatenate([orders, orders[:, ::-1]])
    starts = rng.integers(0, len(ordinary), len(orders))

    # Step k of a chain has the first k columns of its order changed.
    turn = np.argsort(orders, axis=1)
    changed = turn[:, None, :] < np.arange(width + 1)[None, :, None]
    mixed = pd.DataFrame({c: np.repeat(row[c].to_numpy(), changed.shape[0] * changed.shape[1]) for c in row.columns})
    for j, column in enumerate(columns):
        before = ordinary[column].iloc[np.repeat(starts, width + 1)].reset_index(drop=True)
        mixed[column] = mixed[column].where(changed[:, :, j].ravel(), before)

    answers = np.asarray(answer(mixed), dtype=float).reshape(len(orders), width + 1)
    alone = float(answer(row)[0])
    if not np.allclose(answers[:, -1], alone, rtol=1e-4, atol=1e-6):
        raise ValueError("E_INVALID_PARAM: this model moves the rows, or uses columns made from the rows around each row, so one row cannot be explained on its own")
    moves = np.take_along_axis(np.diff(answers, axis=1), turn, axis=1)
    return {
        "answer": alone,
        "usual": float(answers[:, 0].mean()),
        "push": moves.mean(axis=0),
        # How far the average could be off, from how much the chains disagree.
        "unsure": moves.std(axis=0) / np.sqrt(len(orders)),
    }


def answer_of(model: Any, predicted: Any) -> tuple[str, Callable[[pd.DataFrame], np.ndarray]]:
    """What is being explained, as a number, and what kind of number it is.

    A number model: its prediction. A category model: the chance (or the score) of the class it chose.
    """
    if model.task != "classification":
        return "value", lambda frame: np.asarray(model.predict(frame), dtype=float)
    kind = "chance" if score_kind(model) == "probability" else "score"
    chosen = int(np.flatnonzero(model.classes == predicted)[0])

    def score(frame: pd.DataFrame) -> np.ndarray:
        scores = model.scores(frame)
        if scores is None:  # a vote has no score: 1 where the class wins
            return (model.predict(frame) == predicted).astype(float)
        if scores.ndim == 1:  # one distance from the boundary, towards the second class
            return scores if chosen == 1 else -scores
        return scores[:, chosen]

    return kind, score
