"""Dates written as text. 03/02/2026 is 3 February in one file and 2 March in another, so the whole
column of the file decides how it is read (`Ctx.day_first`), and every step and new row follows that.

The exported script holds a copy of these functions (see codegen.py), so they use pandas only."""

import pandas as pd


def as_text(values):
    if pd.api.types.is_float_dtype(values):  # 20260203 in a column with empty cells is held as 20260203.0
        values = values.round().astype("Int64")
    return values.astype("string").str.strip()


def day_comes_first(values):
    """Whether a column writes the day before the month. A number above 12 tells, and so do dots.
    When nothing tells, the month is taken to come first."""
    numbers = as_text(values).str.extract(r"^(\d{1,2})([/.-])(\d{1,2})[/.-]\d").dropna()
    first, second = (numbers[i].astype(int) for i in (0, 2))
    return bool(((first > 12) | (numbers[1] == ".")).any() and not (second > 12).any())


def read_dates(values, day_first=None):
    """A column as dates and times, as they stand in the file: a time zone is left out. What is not a date is empty."""
    if pd.api.types.is_datetime64_any_dtype(values):
        return values
    text = as_text(values).str.replace(r"(:\d{2}(?:\.\d+)?)\s*(?:Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)$", r"\1", regex=True)
    dates = pd.to_datetime(text, errors="coerce", format="mixed")
    if day_comes_first(values) if day_first is None else day_first:
        # Only where the year is last: pandas would also swap the day and the month of 2026-02-03.
        year_last = text.str.match(r"\d{1,2}[/.-]\d").fillna(False).astype(bool)
        dates = dates.where(~year_last, pd.to_datetime(text.where(year_last), errors="coerce", format="mixed", dayfirst=True))
    return dates


def time_order(values, day_first=None):
    """What to sort a column by so that earlier comes first and what is not a date comes last. A column
    that mostly holds something else is sorted as numbers or text."""
    if pd.api.types.is_numeric_dtype(values):
        return values
    dates = read_dates(values, day_first)
    return dates if dates.notna().sum() >= 0.95 * values.notna().sum() else as_text(values).rank()
