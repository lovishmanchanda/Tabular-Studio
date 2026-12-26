# What Tabular Studio does, and what it does not do yet

A plain description of the tool as it is today: the workflow, the features, the models, and the limits. For the design behind it see [docs/README.md](README.md); for everything known to be unfinished, with when it will be dealt with, see [backlog.md](planning/backlog.md).

## In one paragraph

Tabular Studio is a website that runs in your browser. You add a CSV or Excel file, say what you want to predict, clean and prepare the columns, train models, compare them, look at what the best one relies on, test it once on rows it never saw, and take the model and the code away. Python (pandas and scikit-learn) runs inside the page, so **your data never leaves your computer** and nothing is uploaded. Suggestions for the next step come from explicit rules that show their evidence; you can apply, preview, undo or dismiss each one.

## The workflow

Fourteen screens, in order. Each one unlocks when the one before it is done, and Expert mode opens any screen whose needs are met. Everything is saved on your device as you go.

| # | Screen | What you do | What it gives you |
|---|---|---|---|
| 1 | Project | Name the project, say whether you want to predict a number, predict a category, or find groups | the kind of problem, which sets the default score and the models offered |
| 2 | Data | Drop in a CSV or Excel file, or open a sample | a profile of every column: type, empty cells, distinct values, extremes |
| 3 | Target | Choose the column to predict, and which columns to leave out | roles for every column; id-like columns are left out for you |
| 4 | Tidy | Remove duplicate rows, rows with no target, unwanted columns | a cleaner table, before anything is learned from it |
| 5 | Split | Divide the rows into training, validation and test | three parts, kept apart; random, class-balanced, by group or by time |
| 6 | Explore | Look around, using the training rows only | a choice of graphs: how one column is spread (bars and a box), two columns against each other, which columns move with the target, how the number columns relate (a grid), a column within each class, where the empty cells are |
| 7 | Missing values | Fill empty cells and pull in extreme values | fill values learned from the training rows only |
| 8 | Features | Turn text into numbers, scale columns, split dates, drop constant columns | a table of numbers a model can use |
| 9 | Model | Choose a model and a preset (fast, balanced, accurate), or tick several to try | settings you can change in Expert mode |
| 10 | Train | Press start and watch it learn | live pictures, a score on validation rows, run timings |
| 11 | Compare | Rank runs, overlay curves, see what differs between two runs, choose one | a leaderboard that uses validation scores only |
| 12 | Explain | See what the chosen model relies on and where it fails | importance, right and wrong calls, a cut-off to move (two classes), biggest mistakes, a what-if form |
| 13 | Final test | Score the model once on the test rows | an honest score with a range, and a log of every time the test rows were opened |
| 14 | Export | Download the model, the code, a model card and a report; predict for new rows | files and predictions, all made on your computer |

## Features

**Data in**
- Spreadsheets: Excel (`.xlsx`, `.xlsm`, `.xlsb`, `.xls`) and OpenDocument (`.ods`). The first sheet that is not empty is opened, and another can be chosen. A title or note above the column names is found and skipped (the number of rows can be changed in Expert mode), and completely blank rows and columns are dropped. A sheet is read as the CSV it would make, so everything after it works the same: formulas give their saved results, cells with an error count as empty, and a code such as `007` is read as the number 7. A file with a password cannot be opened.
- CSV files with a header line; separator, encoding and missing-value markers can be changed (Expert mode), and a wrong separator is detected and offered as a fix.
- Four samples, all made up: customers who leave (a category, used by the guide), home prices (a number, or whether a home is expensive), and delivery times in a messy file for practising the first steps (repeated rows, gaps, a `?` for a missing number, rows with no answer, a column that never changes and a nearly empty one). A customers file for grouping is listed only on the Data screen, since grouping is not built yet.
- Projects are autosaved in the browser. "Save project file" writes the choices (no data) as JSON, so a project can be reopened with the same data. The sheet, the separator and the other reading settings come back with it.

**Leakage protection**
- Anything that learns from data (fill values, categories, scaling, bin edges, column selection) learns from the training rows only. The pipeline checker refuses a step that learns before the split.
- The test rows are opened once. A repeat, or testing a second model, needs a written reason, which is saved with the run.
- A warning when one column all but gives the answer away: it moves in step with a number target, or on its own separates the classes (a price behind an "expensive" flag). It cannot see a leak that needs two columns together, or a class with fewer than 20 rows.

**Preparation**
Every option shows the name of what it runs in its library (`StandardScaler`, `OneHotEncoder`, `SimpleImputer`, and so on), on the screens, in the Expert settings and in the exported code. The full list of names is in the registry file ([registry.json](../packages/registry/data/registry.json), the `optionNames` of each setting).

- Fill empty cells: median, average, most common value, a fixed value (`SimpleImputer`), from similar rows (`KNNImputer`), or predicted from the other columns (`IterativeImputer`); optional "was missing" marker columns.
- Extreme values: leave, pull in to the usual range (IQR, standard deviations or percentiles), mark or remove rows that look unusual across all number columns together (`IsolationForest` or `LocalOutlierFactor`, Expert mode). Removing only ever touches training rows.
- Text to numbers: one yes-or-no column per value (`OneHotEncoder`), a whole number per value (`OrdinalEncoder`), how often each value appears, binary digits, hashing into a few columns (`FeatureHasher`), the average answer for each value (`TargetEncoder`, with cross-fitting so a row's own answer never reaches its own encoding), or the words of a free-text column (`TfidfVectorizer`).
- Scaling: standard, min-max, robust, max-abs, power (Yeo-Johnson or Box-Cox, `PowerTransformer`) or quantile (`QuantileTransformer`, even or bell-shaped), for all number columns or column by column (Expert mode).
- Dates split into year, month, day, weekday or hour. The whole column decides whether the day comes first (13/02/2026) or the month (02/13/2026), and new rows are read the same way. When nothing in the column tells, the month is taken to come first.
- New columns (Expert mode): ratios, differences, products, logs, powers, equal-width ranges, sine and cosine of a repeating column, the value from some rows above (`shift`) and the average of the rows above. Dates are split into year, month, day, weekday or hour on their own screen section.
- Drop constant columns. The engine also supports selecting columns by correlation, an importance cut, the best k (`SelectKBest`, also by mutual information), recursive elimination (`RFE`), and reducing columns with PCA.

**Models (19)**

| Model | Predicts | What you see while it trains |
|---|---|---|
| Linear regression | number | the weight of each column |
| Ridge regression | number | the weight of each column |
| Lasso regression | number | the weight of each column |
| Elastic net regression | number | the weight of each column |
| Logistic regression | category | the solver's steps and the weight of each column |
| Decision tree | number or category | the tree itself and which columns it uses |
| Random forest | number or category | trees being added, the first trees, column importance |
| Extra trees | number or category | trees being added, the first trees, column importance |
| AdaBoost | number or category | nothing live (one step) |
| Histogram gradient boosting | number or category | nothing live (one step) |
| LightGBM | number or category | nothing live (one step) |
| Bagging | number or category | nothing live (one step) |
| Voting ensemble | number or category | nothing live (one step) |
| Stacking ensemble | number or category | nothing live (one step) |
| Gradient boosting (XGBoost) | number or category | the loss after every round, column importance |
| Neural network | number or category | the layers, connection strengths and the loss after every epoch |
| Nearest neighbours | number or category | nothing live (it stores the rows) |
| Support vector machine | number or category | nothing live (one step) |
| Naive Bayes | category | nothing live (one step) |

There is also a **constant guess** (`DummyClassifier`, `DummyRegressor`), which gives every row the same answer. It is not a real model: it is the bar the others have to beat.

- **Trying several at once:** tick the models to try on the Model screen (six are ticked to begin with, each with an estimate of its time) and one press trains them one after another on the same rows, then ranks them by validation score. Each becomes an ordinary run. An identical earlier run is reused, a model that fails does not stop the others, and Stop ends the whole list.
- **Scores:** the main score is RMSE for numbers and F1 for categories; MAE, R², accuracy, precision, recall, ROC AUC, PR AUC and log loss are also computed. Rules can suggest changing the main score (for example when classes are very uneven).
- **Settings:** each model shows its main settings, and Expert mode shows the library's own ones under their library names (for example `min_samples_split`, `ccp_alpha`, `reg_lambda`). Every setting is used by the engine and written into the exported code; a test checks that none is shown and ignored.
- **Searching for settings:** grid, random or Bayesian (Gaussian process) search on the Model screen. Every combination is scored by cross-validation on the training rows only, so the validation and test rows stay untouched; the best combinations can be applied with one click, then trained as usual.
- **Checking models:** one validation set, k-fold, or k-fold with equal class shares (stratified). The spread across folds is shown.
- **Pacing:** Live, Slow motion and Step by step for the training picture; finished runs can be replayed.
- **Guards:** before a run, an estimate of memory and time from measurements on tables of up to a million rows: a warning from a minute, a refusal from a quarter of an hour or when the browser would run out of memory ([guard-calibration.md](research/guard-calibration.md)).
- **Runs:** every run is saved with its exact pipeline, settings, seed and file fingerprint; the last 50 plus any you mark "kept" are stored.

**Suggestions (32 rules)** cover the file (few rows, duplicates, wrong separator, a `?` or blank space standing for a missing value), the target (uneven classes, one value only), columns (id-like, constant, mostly empty, extreme values, long tails, many categories, near-copies of each other), the split, the model (neural network without scaling, a baseline first, a big file), results (overfitting, underfitting, loss that rises, learning rate), a class the model misses, and a test score far below validation.

**Explain, test and export**
- Why one answer: for a row the model got wrong, or a row typed into the what-if form, how far each column pushed the answer from the usual one, in the columns of the file. It is an estimate (Shapley values by sampling, up to 6,000 mixed rows), it works for all the models, and a push too small to tell from chance is not drawn. It shows what the model used, not what causes the result. A model with columns made from the rows above cannot be explained this way.
- Explain: permutation importance, confusion matrix with per-class precision and recall (categories), predicted against actual with error sizes (numbers), the ten worst rows, a what-if form.
- Cut-off (two-class models): a slider for how high a row must score before it is called the positive class (the second in sorted order), counted on the validation rows. The matrix, false alarms, missed rows, precision, recall and F1 follow it at once, and a cost for each kind of mistake suggests a value. The one you keep is saved with the run and used by the final test, the predictions and every export. Changing it after the final test needs a written reason and tests the run again. A support vector machine shows its own score instead of a probability; hard voting has no slider, and neither has a split without validation rows. Compare keeps ranking models at their own cut-off.
- Final test: scores with a 95% range from resampling the test rows, next to validation scores, with a plain sentence on the gap.
- Export: a model bundle (zip with the model, the preparation, a predict command, the model card, pinned library versions), a plain pandas and scikit-learn Python script that redoes every step and gives the same scores, a Jupyter notebook of the same code, a model card, and a report. Predict for a new CSV or spreadsheet, or one typed row, on your computer.
- Report: one HTML file to share or print (printing makes the PDF) with the data, the steps, the models tried, what the model relies on, the graphs, the cut-off, the final test with its log, and the limits. It holds no scripts and loads nothing. Values from single rows are left out unless you tick a box; then it also has the biggest mistakes, one answer explained, and the graphs that draw each row as a dot. Names of columns and classes are always in it.
- Expert mode: copy the pipeline JSON, and check that the run reproduces (the model is trained again and the scores compared).

**Your own code, and the data window**
- **Your own code (Expert mode):** a Code window for Python with pandas and numpy: oversampling (a SMOTE-style template is included), filters, formulas, cleaning text, or limits learned from the training rows. Three modes (change each part separately, change the training rows only, learn from the training rows then change everything) keep it from reading the test rows. It runs in the browser with no network, is tried on a copy first, shows a plain message with the line number when it fails, and is written into the exported script as it is. Details in [own-code.md](design/own-code.md).
- **Data and versions:** a window that shows the table after any step, with new and changed columns marked, refreshed as steps are added. The test rows are never shown. Every change is kept as a version: look at the data as it was, or go back to it (going back is kept too, so nothing is lost). The last 40 versions are saved with the project.
- **Code in a project file** is shown and must be allowed before it runs.

**The guide:** "Show me how" on the start page opens a sample with a guide. Each screen gets a short explanation and the one thing to do now, and that button is outlined. What is left to do is read from the project, so the guide works on any data and can be switched on or off at any time from Help.

**Help and safety nets:** a Help panel (what the splits mean, why the split comes first, the scores, overfitting, where your data lives); a skip link and focus that follows you to each screen's title; a numbers table under every training chart; a line at the top when something large is downloading for the first time; a message instead of a blank page if a screen fails to draw; a warning when Tabular Studio is open in a second tab or the browser's storage is nearly full; and plain messages when the browser cannot run the engine at all (no WebAssembly, no workers, an insecure address) or lacks isolation (Stop then restarts the engine, about a second); a notice on a phone that a computer or laptop gives a much better experience (it can be dismissed and the app still works); and a message with a reload button if the engine's worker dies, for example when the browser runs out of memory.

**Honesty details:** checking in several rounds is refused while your own code adds rows to the training part (oversampling would put copies of rows on both sides of a round and inflate the score), the test log lists every time the test rows were opened in the project, clipping a column that is mostly one value uses a percentile range instead of fences that would flatten it, and the settings you give a model are kept while you try others.

**More graphs:** Explain adds mistakes against the predicted value and a histogram of the mistakes (number models), ROC and precision-recall curves (two-class models) and precision and recall for each class; Compare adds a bar chart of every run's validation score; every graph can be saved as a PNG picture; the decision-tree view lets you choose how many levels to show.

**Modes:** Guided (explanations, basic settings, all suggestions) and Expert (every setting, only warnings and above, free navigation). Light and dark themes.

## What it cannot do yet

| Not available | Why, and when |
|---|---|
| **Finding groups (clustering)**: K-means, DBSCAN and hierarchical clustering exist in the engine, but there are no screens for them | needs its own Compare, Explain and Export screens; planned for a later version ([clustering-variant.md](design/clustering-variant.md)) |
| **Time series and forecasting** | needs time-aware splits, features and checks |
| **Images, text, audio, convolutional or transformer networks** | would need a second engine; the pipeline format allows it |
| **Models not in the list**: for example CatBoost (not available in the browser engine), Gaussian processes, discriminant analysis, ordinal and multi-label models | none is built in. They are small additions (see below), but each needs a Model card, presets, a guard and tests |
| **More than one target column**, joining several tables | one table, one target |
| **Other file types** (Parquet, JSON, a database) | CSV and spreadsheets only |
| **A built-in SMOTE step** | the imbalanced-learn library is not in the browser engine. A SMOTE-style template for your own code is included, and class weights are suggested where a model has them |
| **Very large files**: loading and profiling 1 million rows by 50 columns worked, but nothing larger was tried, and training time and memory are estimated, not measured on big files | an optional local companion (speed, GPU, big files) is designed, not built |
| **GPU** | only through the companion |
| **ONNX export, a fairness check** | after version 1 |
| **Sharing a project with run history**, or working together | the project file carries choices only; runs stay on the device |
| **A canvas to draw the pipeline** | the wizard is first; the pipeline file already allows it |
| **Firefox, phones and tablets** | built for Chrome and Edge on a computer; Safari's engine passes the automatic tests, Firefox and touch devices are not tested yet. On a phone the page works but asks you to use a computer |

## How the limits were measured

- **Start-up:** the engine takes about 7 s to start on a Mac and about 20 s on a Windows laptop (the first visit downloads the Python runtime, about 20 MB, and the browser keeps it). The first step that needs scikit-learn downloads about 20 MB more and adds a few seconds.
- **Speed:** tree models run about 1.2 to 1.8 times slower than native Python on one thread; a neural network 5 to 7 times slower (about 94,000 row-epochs a second on the Mac).
- **Stop** ends a neural-network run in under 60 ms when the page is served with the isolation headers described in [tech-stack.md](architecture/tech-stack.md).
- Numbers are from one Mac and one Windows laptop, in Chrome and Edge. See [spike-results.md](research/spike-results.md).

## Adding a model

Models are described in one shared file, so adding a scikit-learn model touches few places:

1. `packages/registry/data/registry.json`: the model's name, what it can predict, and each setting with its type, default and range.
2. `packages/nodes-py/src/tabular_studio_nodes/steps_model.py`: one branch in `build_estimator` that creates it from the settings.
3. `apps/web/src/pipeline/models.ts`: a card (what it is good at, what you will see) and three presets.
4. `apps/web/src/training/guard.ts`: a memory factor, and a size warning if it slows down on big files.
5. `packages/nodes-py/src/tabular_studio_nodes/codegen.py`: the same branch for the exported script, so the script matches the app.
6. Tests: the list of models in `packages/nodes-py/tests/test_run_train.py` and `apps/web/test/models.test.ts` check that it trains, validates, exports and that every preset is valid.

A live training picture is optional: without one the Train screen says the model trains in one step.
