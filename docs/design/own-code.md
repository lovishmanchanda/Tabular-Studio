# Your own code, and the data and versions window

Two windows let a person go past the fixed steps: one to write Python for the table, one to watch the data change and to go back to any earlier version. Both open from the top bar and dock under the current screen, so the screen they relate to stays in view.

## Your own code (Expert mode)

A step called "Your own code" holds Python the person wrote. It runs in the engine, which in the browser is Python inside WebAssembly. That engine has no network of its own, and the page's security policy allows connections to the page's own address only, so the code can read the tables it is given and nothing else.

The code defines `transform(df)`, and in one mode also `fit(train)`. `pd` (pandas), `np` (numpy), `TARGET` (the name of the target column) and `SEED` are ready to use, and anything else the engine has can be imported. The mode decides what the code can see, so no mode can leak the test rows:

| Mode | The code | What it may do |
|---|---|---|
| Each | `transform(df)`, called on the training, validation and test rows one part at a time, and on new rows at prediction | change values and add columns; keep every row and the target column. It learns nothing because it only ever sees one part |
| Train | `transform(df)`, called on the training rows only | add or remove rows (oversampling, filtering); keep the same columns. The other parts and new rows pass through unchanged |
| Learn | `fit(train)` on the training rows only, then `transform(df, state)` on every part and on new rows | learn something from the training rows (limits, a model) and apply it everywhere. The state must be something that can be saved |

The step always runs after the split, before encoding or at the end (the person chooses). A mistake in the code is reported with the line number and the text of that line, and a result that breaks a rule (not a table, a different number of rows in a mode that must keep them, the target column removed, new columns in training-only mode) is refused with the reason.

What the code learned is saved with the model, so a bundle can prepare new rows. The compiled functions are not saved: they are rebuilt from the code.

Code may sort the rows. To put each answer beside its own row, a prediction runs the code once more with a numbered extra column and reads from it how the rows moved; if that column does not come back unchanged, the row numbers (the index) are used. Code that sorts, numbers the rows again (`ignore_index=True`, `reset_index()`) **and** returns only chosen columns or changes every number column cannot be followed, so the Code window asks people to keep the row numbers.

The exported script and notebook contain the code as it was written, in a function, so the script gives the same scores as the app. A test runs every template and checks that.

### Code in a project file

A project file someone else made can contain code. When one is opened, the code is shown first, with three choices: open without the code, open with it, or cancel. Code in a project saved on the person's own device is not asked about.

### Templates

`packages/registry/data/code-templates.json` holds the starting points: SMOTE-style oversampling, repeating rows of the rarer classes, keeping rows that match a condition, a new column from a formula, clipping to limits learned from the training rows, tidying text, and a logarithm of chosen columns. The page lists them; the Python tests run every one.

## Data and versions

The window shows the table as it leaves any step: the first rows of the training or validation part, a step chooser, and a line saying how many rows each part has and what the step changed (new columns, changed columns, removed columns, the row count). It looks again after every change. Results that were already worked out come from the cache, so looking is quick.

The test rows are never shown. Seeing them while choosing steps would defeat the final test, so the engine refuses to return them.

Every change to the choices is kept as a version: the choices as they were before that change, with a time. A version can be looked at (the data window shows the table as it would have been) or gone back to. Going back keeps the choices as they were when going back began as a new version, so it can be undone. Up to 100 versions are kept while the page is open, and the last 40 are saved with the project.

## Not built

- The editor has line numbers, a tab key and a mark on the line an error points at, but no colouring or completion.
- A time limit (120 seconds by default) stops code that loops forever, checked at every loop turn and function start. One long call into numpy or scikit-learn cannot be interrupted until it returns; the Stop button covers that.
- The table shows at most 200 rows and 60 columns of a step, and only the first rows.
- Versions record the choices, not the data. Going back runs the steps again (from the cache where it can).
