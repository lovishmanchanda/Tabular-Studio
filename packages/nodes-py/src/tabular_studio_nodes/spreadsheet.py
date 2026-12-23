"""Excel and OpenDocument files, read as the text a CSV of the same sheet would hold.

Going through text means a sheet and its CSV copy give exactly the same table, so nothing after the
loader has to know which kind of file it was. The reader (python-calamine) is loaded by pandas on
first use: the browser only downloads it when a spreadsheet is opened.
"""

from __future__ import annotations

import io
from functools import cache
from typing import Any

import pandas as pd

#: The first bytes of a zip (.xlsx, .xlsb, .ods) and of an old Office file (.xls).
_MARKS = (b"PK\x03\x04", b"\xd0\xcf\x11\xe0")
#: Rows looked at to find where the table starts.
_TOP = 20
#: Cells as they are in the sheet: no names, no guessed types, and only blank cells are empty.
_AS_IT_IS: dict[str, Any] = {"header": None, "dtype": object, "na_values": [""], "keep_default_na": False, "engine": "calamine"}


def is_spreadsheet(source: Any) -> bool:
    """Told from the content, because a file's name can be wrong. `source` is a path or an open file."""
    if hasattr(source, "read"):
        head = source.read(4)
        source.seek(0)
    else:
        with open(source, "rb") as handle:
            head = handle.read(4)
    return head in _MARKS


def _rows_above(top: pd.DataFrame) -> int:
    """Rows before the column names. A title or a note fills only a few cells of the table's width."""
    filled = top.notna().sum(axis=1)
    return 0 if top.empty else int((filled > filled.max() / 2).idxmax())


def settle(source: Any, settings: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """The reading settings that fit this file, and the sheets it has (none for a text file).

    A sheet that was asked for is kept when the file has it. Otherwise the first sheet that is not
    empty is taken, and the row its column names are on is worked out.
    """
    if not is_spreadsheet(source):
        # Settings made for a spreadsheet say nothing about a text file.
        return ({**settings, "sheet": None, "skipRows": None} if settings.get("sheet") else settings), []
    with pd.ExcelFile(source, engine="calamine") as book:

        @cache
        def top(name: str) -> pd.DataFrame:
            return pd.read_excel(book, sheet_name=name, nrows=_TOP, **_AS_IT_IS)

        sheets = [str(name) for name in book.sheet_names]
        sheet, skip = settings.get("sheet"), settings.get("skipRows")
        if sheet not in sheets:
            sheet, skip = next((name for name in sheets if not top(name).empty), sheets[0]), None
        if skip is None:
            skip = _rows_above(top(sheet))
    return {**settings, "sheet": sheet, "skipRows": skip}, sheets


def sheet_text(source: Any, sheet: str, skip_rows: int | None) -> io.StringIO:
    """One sheet as CSV text, without the rows and columns that are completely blank."""
    cells = pd.read_excel(source, sheet_name=sheet, skiprows=skip_rows, **_AS_IT_IS)
    cells = cells.dropna(how="all").dropna(axis=1, how="all")
    if cells.empty:
        raise ValueError(f"E_EMPTY_SHEET: the sheet '{sheet}' is empty")
    return io.StringIO(cells.to_csv(index=False, header=False))
