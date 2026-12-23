"""A spreadsheet must give the same table as a CSV of the same sheet, all the way through."""

import datetime as dt
import io
import json
import subprocess
import sys

import openpyxl
import pandas as pd
import pytest
from helpers import make_pipeline
from tabular_studio_nodes import session
from tabular_studio_nodes.codegen import to_script
from tabular_studio_nodes.spreadsheet import is_spreadsheet
from test_run_train import hashes_of

STEPS = [("split", {}), ("impute", {"columns": ["age"]}), ("encode", {"columns": ["city"]}), ("model", {"algorithm": "ridge"}), ("validate", {"method": "holdout"})]


def workbook(**sheets) -> bytes:
    """An .xlsx with these sheets, each a list of rows."""
    book = openpyxl.Workbook()
    book.remove(book.active)
    for name, rows in sheets.items():
        sheet = book.create_sheet(name)
        for row in rows:
            sheet.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


@pytest.fixture
def homes(housing) -> pd.DataFrame:
    """The sample as a sheet holds it: Excel has one kind of number, so 4.0 is 4."""
    return housing.convert_dtypes()


def rows_of(frame: pd.DataFrame) -> list[list]:
    return [list(frame.columns), *frame.astype(object).where(frame.notna(), None).values.tolist()]


def opened(data: bytes, **settings) -> dict:
    return json.loads(session.open_file(data, json.dumps(settings)))


def train(data: bytes, pipeline: dict) -> dict:
    opened(data, **{k: p["value"] for k, p in pipeline["nodes"][0]["params"].items()})
    return json.loads(session.run_train(json.dumps(pipeline), json.dumps(hashes_of(pipeline)), "r1", "off", lambda _: None))


@pytest.fixture(autouse=True)
def fresh():
    session.reset()
    yield
    session.reset()


def test_a_sheet_reads_like_its_csv(homes):
    csv = opened(homes.to_csv(index=False).encode())
    sheet = opened(workbook(Homes=rows_of(homes)))
    assert sheet["profile"] == csv["profile"]
    assert csv["sheets"] == [] and csv["settings"] == {}
    assert sheet["sheets"] == ["Homes"] and sheet["settings"] == {"sheet": "Homes", "skipRows": 0}


def test_titles_blank_rows_and_empty_sheets_are_passed_over():
    table = [["name", "size", None, "when"], ["a", 1, None, dt.date(2026, 1, 5)], [None] * 4, ["b", None, None, dt.date(2026, 2, 5)]]
    data = workbook(Notes=[], Sales=[["Report 2026"], [], *table], Other=[["x", "y"], [1, 2]])
    first = opened(data)
    assert first["settings"] == {"sheet": "Sales", "skipRows": 2} and first["sheets"] == ["Notes", "Sales", "Other"]
    assert first["profile"]["rows"] == 2
    assert {c["name"]: c["dtype"] for c in first["profile"]["columns"]} == {"name": "category", "size": "float", "when": "datetime"}
    # another sheet, and a start row the person set by hand
    assert opened(data, sheet="Other")["settings"] == {"sheet": "Other", "skipRows": 0}
    assert opened(data, sheet="Sales", skipRows=3)["profile"]["rows"] == 1
    with pytest.raises(ValueError, match="'Notes' is empty"):
        opened(data, sheet="Notes", skipRows=0)


def test_missing_markers_and_mixed_cells_follow_the_settings():
    data = workbook(S=[["a", "b"], ["NA", 5], ["?", "x"], ["ok", 2.5]])
    a, b = opened(data)["profile"]["columns"]
    assert a["missing"] == 1 and b["dtype"] in ("string", "category")
    assert opened(data, missingMarkers=["", "?"])["profile"]["columns"][0]["missing"] == 1
    assert opened(data, missingMarkers=["", "NA", "?"])["profile"]["columns"][0]["missing"] == 2


def test_a_text_file_can_skip_rows_too():
    out = opened(b"made by hand\na,b\n1,2\n3,4\n", skipRows=1)
    assert [c["name"] for c in out["profile"]["columns"]] == ["a", "b"]


def test_the_kind_of_file_is_told_from_its_content(tmp_path):
    (tmp_path / "really.csv").write_bytes(workbook(S=[["a", "b"], [1, 2]]))
    (tmp_path / "plain.xlsx").write_text("a,b\n1,2\n")
    assert is_spreadsheet(tmp_path / "really.csv") and not is_spreadsheet(tmp_path / "plain.xlsx")
    assert json.loads(session.open_file(str(tmp_path / "really.csv")))["profile"]["rows"] == 1


def test_scores_predictions_and_the_script_match_the_csv(homes, tmp_path):
    data = workbook(Read_me=[["Homes sold in 2026"]], Homes=[["Homes sold"], [], *rows_of(homes)])
    plain, sheet = make_pipeline(STEPS), make_pipeline(STEPS)
    sheet["nodes"][0]["params"] = {"sheet": {"value": "Homes", "source": "user"}, "skipRows": {"value": 2, "source": "user"}}
    csv_scores = train(homes.to_csv(index=False).encode(), plain)["validation"]
    scores = train(data, sheet)["validation"]
    assert scores == csv_scores

    # new rows may come as another workbook or as a CSV, whatever the model was built from
    new = homes.tail(20)
    answers = [json.loads(session.predict_file("r1", source))["csv"]
               for source in (new.to_csv(index=False).encode(), workbook(New=[["March"], *rows_of(new)]))]
    assert answers[0] == answers[1]

    (tmp_path / "homes.xlsx").write_bytes(data)
    (tmp_path / "run.py").write_text(to_script(sheet))
    done = subprocess.run([sys.executable, "run.py", "homes.xlsx"], cwd=tmp_path, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr[-1500:]
    line = next(x for x in done.stdout.splitlines() if x.startswith("Validation scores"))
    assert json.loads(line[line.index("{"):]) == pytest.approx(scores)
