#!/bin/bash
# Times and sizes each model on generated tables inside Pyodide, the browser engine's runtime.
# Usage: experiments/guard-calibration/run.sh   (about 25 minutes; writes results.jsonl)
cd "$(dirname "$0")/../.." || exit 1
OUT=experiments/guard-calibration/results.jsonl
: > "$OUT"
export TABULAR_STUDIO_PYTHON=${TABULAR_STUDIO_PYTHON:-python}
run() { timeout 900 node experiments/guard-calibration/measure.mjs "$@" 2>/dev/null | grep '^{' >> "$OUT" || echo "{\"algorithm\":\"$1\",\"rows\":$2,\"status\":\"timeout or crash\"}" >> "$OUT"; }
for n in 200000 1000000; do for a in linear_regression ridge lasso decision_tree; do run $a $n regression; done; run logistic_regression $n classification; run naive_bayes $n classification; done
for n in 50000 200000 500000; do run random_forest $n regression; done
for n in 200000 1000000; do run gradient_boosting $n regression; done
for n in 100000 500000; do run mlp $n regression; done
for n in 20000 100000; do run knn $n regression; done
for n in 2000 5000 10000 20000; do run svm $n regression; done
