"""Gives the audit the real engine's answers, run natively (the same Python code the page runs).

    python bridge.py open  file.csv [settings.json]
    python bridge.py early file.csv pipeline.json [settings.json]
    python bridge.py train file.csv jobs.json [settings.json]
        jobs.json: {"runs": [{"id": ..., "pipeline": {...}}], "test": "<id of a run to test, or null>"}
"""
import json, os, sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "packages" / "nodes-py" / "src"))
os.environ.setdefault("TABULAR_STUDIO_REGISTRY", str(root / "packages" / "registry" / "data" / "registry.json"))

from tabular_studio_nodes import session  # noqa: E402

mode, csv = sys.argv[1], sys.argv[2]
extra = sys.argv[3] if len(sys.argv) > 3 else None
settings_at = {"open": 3, "early": 4, "train": 4}[mode]
settings = Path(sys.argv[settings_at]).read_text() if len(sys.argv) > settings_at else "{}"
opened = json.loads(session.open_file(csv, settings))
if mode == "open":
    print(json.dumps(opened["profile"]))
elif mode == "early":
    print(session.run_early(Path(extra).read_text(), "{}"))
else:
    jobs = json.loads(Path(extra).read_text())
    out = []
    for job in jobs["runs"]:
        outcome = json.loads(session.run_train(json.dumps(job["pipeline"]), "{}", job["id"], "off", lambda _m: None))
        entry = {"id": job["id"], "outcome": outcome}
        if jobs.get("test") == job["id"] and outcome["status"] == "succeeded":
            entry["test"] = json.loads(session.test_run(job["id"], "[]", ""))
        out.append(entry)
    print(json.dumps(out))
