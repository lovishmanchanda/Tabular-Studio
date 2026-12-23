"""The model bundle: a zip with the trained model, the preparation it needs, and a command that
predicts for a new file. It runs anywhere Python with the listed libraries runs. Nothing is uploaded."""

from __future__ import annotations

import io
import pickle
import platform
import zipfile
from importlib import metadata
from pathlib import Path
from typing import Any

from .apply import prepared_nodes, required_columns
from .registry import _registry_path

LIBRARIES = ("numpy", "pandas", "scikit-learn", "scipy", "xgboost", "lightgbm", "pyarrow", "python-calamine")

PREDICT = '''"""Predicts with the model in this folder.

    python predict.py new_data.csv predictions.csv

The new file, a CSV or a spreadsheet, needs the same columns as the training file (see
columns.txt). The predictions file holds your rows with the prediction added. The model is stored as a Python pickle: only open
bundles from people you trust.
"""

import os
import pickle
import sys

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
os.environ.setdefault("TABULAR_STUDIO_REGISTRY", os.path.join(here, "registry.json"))

import pandas as pd  # noqa: E402
from tabular_studio_nodes.apply import predictions, prepare_new, read_new_file  # noqa: E402

if len(sys.argv) != 3:
    raise SystemExit("Usage: python predict.py new_data.csv predictions.csv")

with open(os.path.join(here, "model.pkl"), "rb") as handle:
    bundle = pickle.load(handle)

raw = read_new_file(bundle["pipeline"], sys.argv[1])
prepared = prepare_new(bundle["pipeline"], bundle["fitted"], raw)
result = pd.concat([raw.reset_index(drop=True), predictions(bundle["model"], prepared).reset_index(drop=True)], axis=1)
result.to_csv(sys.argv[2], index=False)
print(f"Wrote {len(result)} predictions to {sys.argv[2]}")
'''


def versions() -> dict[str, str]:
    out = {"python": platform.python_version()}
    for name in LIBRARIES:
        try:
            out[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            continue
    return out


def readme(name: str, task: str, target: str, algorithm: str, found: dict[str, str]) -> str:
    libs = "\n".join(f"    pip install {k}=={v}" for k, v in found.items() if k != "python")
    return f"""# {name}

A {task} model that predicts {target} ({algorithm.replace('_', ' ')}), made with Tabular Studio.

## Use it

Install the libraries it was made with (versions matter for a saved model):

{libs}

Then predict for a new file:

    python predict.py new_data.csv predictions.csv

The new file can also be a spreadsheet (`pip install python-calamine`). `columns.txt` lists the
columns it must have. `MODEL_CARD.md` says what the model learned from and where to be careful. `model.pkl` is a Python pickle: only open bundles from people you trust.

Made with Python {found.get('python', '')}.
"""


def build_bundle(pipeline: dict, fitted: dict[str, Any], model: Any, card: str, name: str, target: str | None = None) -> bytes:
    keep = {n["id"] for n in prepared_nodes(pipeline)}
    payload = {
        "pipeline": pipeline,
        "fitted": {k: v for k, v in fitted.items() if k in keep},
        "model": model,
    }
    found = versions()
    package = Path(__file__).resolve().parent
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("model.pkl", pickle.dumps(payload, protocol=pickle.HIGHEST_PROTOCOL))
        zf.writestr("predict.py", PREDICT)
        zf.writestr("MODEL_CARD.md", card)
        zf.writestr("columns.txt", "\n".join(required_columns(pipeline)) + "\n")
        zf.writestr("requirements.txt", "\n".join(f"{k}=={v}" for k, v in found.items() if k != "python") + "\n")
        zf.writestr("README.md", readme(name, pipeline["task"]["type"], target or "the target", model.algorithm, found))
        zf.writestr("registry.json", Path(_registry_path()).read_text(encoding="utf-8"))
        for source in sorted(package.glob("*.py")):
            zf.writestr(f"tabular_studio_nodes/{source.name}", source.read_text(encoding="utf-8"))
    return buffer.getvalue()
