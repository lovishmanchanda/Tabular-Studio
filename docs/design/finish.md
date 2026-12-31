# Finishing a model: explain, test, export and predict

How the last three screens work and why. The screens themselves are described in [wizard-screens.md](wizard-screens.md); this note covers what runs behind them. Everything here runs in the same engine as training, on the user's computer, and nothing is uploaded.

## A trained model lives in the engine, and can be rebuilt

After a training run the engine keeps the newest three runs in memory: the fitted model, what every preparation step learned, and the prepared rows (training, validation, test). Explain, the test, predictions and the bundle all read from there.

A reload empties the engine, but the run record in the browser still holds the exact pipeline, the seed, the step hashes and the file's fingerprint. When a screen needs a model that is not in memory, the page trains it again from that record with no live events, after checking that the open file has the same fingerprint. The new validation scores are compared with the saved ones:

- identical to the last digits means the run **reproduces** (same code, same seed, same file). The Export screen shows this in Expert mode as the reproduce check.
- a difference means something changed since the run: the file, the engine version or a library.

## What the engine learned travels with the cache

A model needs what every earlier step learned (fill values, category lists, scaling, bin edges, chosen columns) to prepare a new row. When a step's result comes from the result cache, the steps before it are not run, so their learning would be missing. Each cache entry therefore stores what all the steps up to it learned, keyed by step hash, and loading an entry brings that back. The entry is stored as bytes (Feather for the tables, a pickle for the learned objects), which also lets the page keep entries in IndexedDB between visits: up to 200 MB, the longest-unused first. A saved entry can only be used for the same file and settings, because both are part of its hash.

## Explain

Computed on the validation rows (the training rows if the split kept none, and the screen says so). The test rows are never read here.

- **What the model relies on:** permutation importance. Each feature (one-hot columns of one source column together) is shuffled three times on up to 1,500 rows, and the drop in the main score (R² or accuracy) is the importance. It works for every model, unlike built-in importances. A value at or below zero means the column made no difference.
- **Right and wrong calls:** the confusion matrix with precision, recall, F1 and rows per class.
- **Predicted against actual:** up to 400 points, with mean error, mean absolute error and the 90th percentile of the error.
- **Where it fails:** the ten biggest mistakes (the most confident wrong calls, for a classifier) with the values the model saw for its four most important columns. Those values are after filling and scaling, because the link to the original row is lost at the split. Showing the original values is in the backlog.
- **What if:** a form with one input per feature, started at the median or most common value. A blank box means the value is unknown, and the learned fill is used.

## The final test

The test rows have not been used for anything, including choosing between models. Screen 13 states that, and asks for one click. Scoring the model adds a 95% range for the main score by resampling the test rows 300 times, so a small test set shows how much it can swing.

The run record keeps `testAccess`, a list of when the test rows were scored and why. The first entry is "First final test". A second look needs an unlock with a written reason of at least five characters, which is added to the list. The rule covers the whole project: once any run's test rows have been opened, testing a different run needs a reason too, because choosing between models by their test scores uses the test rows to choose. The engine also refuses a repeat without a reason within a visit. The log cannot stop someone who clears the browser's storage, but it makes honest use the easy path and shows every extra look in the model card's history.

Rule R11 fires after the test when the test score is more than 10% worse than the validation score. It explains the two usual causes (a small test set, or something that helped on validation rows and is missing in new data) and offers no change, because tuning now would use the test rows to choose. Rule R10 (on Compare) fires when a class with at least five validation rows has recall under 20%, and offers `class_weight = balanced` where the model has it.

## Export

| File | What it is | How it is checked |
|---|---|---|
| Model bundle (zip) | the fitted model and everything needed to prepare new rows (a pickle), the engine's Python files, a `predict.py` command, the model card, the pinned library versions and the required column names | a bundle made in the browser was opened and used by native Python with the pinned versions; predictions match the in-app ones |
| Python script | plain pandas and scikit-learn code, one section per step, reading the same file, with the same seed | a test runs the script and the app on the same pipelines and compares the validation scores: 11 pipelines (every model family, all split strategies used, every kind of preparation step) agree to six digits |
| Notebook | the same sections as cells, each with a markdown note | valid notebook JSON, and its code cells compile |
| Model card | data used, how it was prepared, scores (validation and test), limits, versions | contents are tested; the limits come from fixed rules (small file, few validation rows, rare class, a column mostly empty, a big test gap) |

The script ends with the final test behind a switch (`RUN_FINAL_TEST = False`), so running it does not open the test rows by accident.

The report is made by the page and not by the engine: it is drawn with the same graphs as Explain and turned into one HTML file without scripts. What it holds, and what it leaves out, is in [next-features.md](../planning/next-features.md) (section 6).

Not built: ONNX export, and code export for clustering models.

## Predicting for new rows

A new CSV or spreadsheet is read with the reading settings of the training file, where they fit, checked for the required columns (a missing one is named), and passed through the learned steps in order. Steps that only make sense for training data (removing duplicates, filtering rows, the split) are skipped, because new rows are predicted as they come, and outlier removal only applies to training rows. The result is the rows with a prediction added, plus a probability per class for classifiers. A value of a category the model never saw becomes one extra group (or an error, if the encoder was set to refuse unseen values).

## Security note

A bundle holds a Python pickle, which runs code when it is opened. The bundle says so in its README and in `predict.py`, and tells people to open only bundles they trust. The browser also stores cache entries as pickles in IndexedDB; only the page's own origin can write them, but a hostile script on that origin could. The strict Content Security Policy planned for Phase 5 closes that route (see the backlog).
