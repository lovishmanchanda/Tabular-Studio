# Tabular Studio: roadmap and improvements (draft 0.1)

Companion to [tech-stack.md](../architecture/tech-stack.md) and [backlog.md](backlog.md), which lists every known limit, untested area and future item. The design docs describe a lot. This file says what to build first, in what order, and what would make the product better than a notebook replacement.

## Biggest risk to manage: scope

The docs cover 14 screens, about 60 rules, 15 algorithms, clustering, a companion, GPU, and canvas mode. Building all of it before anyone uses it is the likeliest way to fail. So:

- Ship a **small vertical slice** first, with real users and real datasets.
- Keep the rest in the docs as the direction, not as the first release.

## MVP (v1)

| Area | In v1 | Later |
|---|---|---|
| Tasks | classification and regression on CSV | clustering, forecasting, images, text |
| Algorithms | logistic and linear regression, ridge, random forest, XGBoost, neural net (with a size cap) | SVM, KNN, naive Bayes, Lasso, others |
| Engine | browser only | companion and GPU |
| Screens | all supervised screens 1 to 14 | clustering variant, canvas mode |
| Rules | the 15 to 20 highest-value rules (below) | the rest of the catalogue |
| Compare | leaderboard, settings diff, kept runs | tuning sweeps, replay of old runs |
| Export | model bundle, Python script, model card | ONNX |
| Projects | autosave on device, export and import a project file | sharing |
| Modes | Guided, plus a light Expert mode | full Expert mode |
| Theme | light and dark | custom themes |

### Rules to ship first

Chosen because each is common, easy to explain, and cheap to get right: D01, D03, D04, T01, T04, C01, C02, C04 to C06, C07, C08, C09, C12, S01, S02, M01, M04, M05, R01, R03, R09. Everything else waits until real data shows what users hit.

### Definition of done for v1

- A new user trains and exports a model from a sample dataset in under 5 minutes without reading anything.
- Five real datasets from real people run end to end without errors.
- No ordering of steps in the wizard can leak test data.
- Works in Chrome and Edge; Firefox and Safari either work or show a clear message.
- Passes the accessibility checks and a keyboard-only walkthrough.

## Phases

| Phase | Work | Output |
|---|---|---|
| 0. Foundations | monorepo, registry, schema and generated types, Python node package, pipeline validator, golden fixtures, contract-test harness | validator rejects leakage; same node code passes tests in Pyodide and natively |
| 1. Data in | engine worker, loading screen, CSV import, profiling, screens 1 to 5 (Project, Data, Target, Tidy, Split), project save | a user can load a file and split it |
| 2. Prepare | rule engine core, screens 6 to 8 (Explore, Missing values, Features), suggestions with preview and undo | cleaning and features work, suggestions apply cleanly |
| 3. Train | screens 9 to 11 (Model, Train, Compare), event stream, live visuals for the MVP algorithms, cancel flag | live training with working cancel |
| 4. Finish | screens 12 to 14 (Explain, Final test, Export), batch prediction, model card, notebook export; also from the backlog: persisting the result cache (B04), rules R10 and R11 (B10), the reproduce check (B25), the data quality summary (B34) | complete flow end to end |
| 5. Harden | accessibility, cross-browser, error states, performance budget, first-run experience, docs and help; also from the backlog: the Windows start-up time (B01), Stop without isolation (B02), loading stages (B03), storage meter and multi-tab safety (B05), calibrating the memory guard on big files (B06), rows flowing through the pipeline strip (B09), interface polish (B13), Firefox, Safari and normal-window Windows runs (B20 to B22), end-to-end tests (B23) | beta-ready |
| 6. Beta | real users and datasets, tune rule thresholds, fix what hurts; also from the backlog: the rule audit on public datasets (B24), deciding which unbuilt rules to add (B10), the decision log (B35) | v1 release |

No dates are given because the team size and hours are not known yet.

### Progress

| Phase | State |
|---|---|
| 0. Foundations | Done. Registry, validator, Python steps and the contract test are merged. |
| 1. Data in | Done. The web app shell, the Python engine in a worker with a loading screen, the startup, project, data, target, tidy and split screens, autosave with Continue, and a project file. Verified in the browser by running a sample from start to split, closing the page and continuing. |
| 2. Prepare | Done. The rule engine (22 rules, each with fires, does-not-fire and boundary fixtures, an idempotence test and a validity test), step hashing with an outdated marker, a Feather-with-lz4 result cache in the engine, the suggestions panel with preview, Undo and dismissal, and the Explore, Missing values and Features screens. Verified in the browser from a sample through all three screens, including a reload. |
| 3. Train | Done. Live training for the six MVP models (neural network, random forest, XGBoost, linear, ridge and logistic regression) with a numbered event stream, Slow and Step pacing, run records with replay, a leaderboard ranked by validation only, run comparison, the Model, Train and Compare screens, the memory guard, and rules M09, M10 and R05 to R07. Verified in the browser: each algorithm trains and draws, Stop ends a neural-network run in 57 ms, a 6-second run kept the main thread free of tasks over 50 ms, and a stored run replays. |
| 4. Finish | Done. Explain, Final test and Export screens; the final test with a logged unlock; the model bundle, Python script, notebook and model card; predicting for a new CSV and for one row; the result cache kept between visits; the reproduce check; the data quality summary (in the model card); rules R10 and R11. Verified in the browser from a saved project through all three screens, with a bundle made in the browser used by native Python, and by tests that run the generated script against the app on 11 pipelines. |
| 5. Harden | Done except what needs other machines (Firefox, Windows, see the backlog). Built: the five models that had no card (lasso, decision tree, nearest neighbours, support vector machine, naive Bayes) are on the Model screen, with a live tree and a guard for big support-vector runs; the page starts with 260 KB of script instead of 564 KB (screens load on demand and while idle, the schema compiler and unused pyarrow are gone, images shrunk); a strict content security policy with no inline script and no eval, the other security headers, cache rules, page descriptions, a 404 page and robots.txt; stricter project-file import; tab titles; and a few interface fixes. Also done: a Help panel, a skip link and focus on the screen title, first-time download notices, browser-support messages, a storage warning and a request to keep saved work, a warning for a second open tab, an error boundary, a numbers table under charts, and a check that Stop works without isolation (it restarts the engine in about a second). Also done: rows shown after each step, an axe run with fixes, a memory and time guard measured on tables of up to a million rows, and end-to-end tests that pass in Chromium and WebKit; the bottom bar no longer hides content. Left: Firefox (would not start on the development Mac), normal-window Windows runs and the Windows start-up time (the laptop was off the network), and repeating the guard calibration on Windows. |
| 6. Beta | Started. The rule audit on five public datasets is done ([rule-audit.md](../research/rule-audit.md)): three rules added (a stand-in for a missing value, extreme values, long tails), a gap between the two category rules closed, five wording and logic fixes. Real users and their files are still to come. |

Notes from Phase 1 that change the plan slightly: the profile of the training rows is computed in Python at the split and returned with the part sizes (needed by every later rule); the early steps can be rebuilt from the saved choices, so a saved project only stores the choices and the CSV bytes, not intermediate data; Playwright end-to-end tests are postponed because they download browsers outside the repository folder, so Phase 1 was checked in the built-in browser and by unit tests.

Notes from Phase 2 that change the plan slightly: the rules read two profiles, the file as loaded (for facts about the file) and the training rows right after the split (for every choice made from statistics), and the engine returns a third, the training rows as they leave the last step, so the screens can show what a model would receive. The result cache lives in the engine's memory for now; keeping it in the browser's storage across visits waits for Phase 3, where model files need the same storage budget. The Python side loads scikit-learn and pyarrow the first time a pipeline needs them (about 4 s on the Mac), not at start-up. Suggestions add a fifth patch operation, `setMetric`, because T04 needs to change the metric. Rules C10, C11 and C13 and the Expert-mode switch for exploring all rows are not built yet; they are outside the first set of rules.

Notes from Phase 3 that change the plan slightly: the other algorithms in the registry (trees, KNN, SVM, naive Bayes, the clustering methods) still train, but without a live view; only the six in the MVP list are in the Model screen. Tuning sweeps and replay stay in the after-v1 list, as planned. The result cache and run records are kept in the browser's storage (one record per run, events in a separate key, 50 runs plus kept ones); the stored event log is capped at 1 MB per run instead of 5 MB. Without cross-origin isolation, Stop has to restart the Python engine, which takes several seconds and reopens the file. XGBoost is now fetched only when a boosting model is trained, which keeps the first load smaller.

Notes from Phase 4 that change the plan slightly: the generated script and the app are tested against each other on 11 pipelines, which caught two mistakes in the generator. Checking the finished flow in the browser found a real engine bug that the unit tests had missed: what earlier steps learned must travel with a cached result, or a model built from the cache cannot prepare new rows. The data quality summary lives in the model card, not on Tidy; a card on Tidy is still open. The `test` and `export_model` steps are not added to the saved pipeline: the test result and its log are kept in the run record, and exports are made from the run's own pipeline. The log is project-wide: after one run's test rows are opened, testing any other run also needs a written reason. ONNX and an HTML or PDF report stay after v1. See [finish.md](../design/finish.md).

Notes from Phase 5 so far: the browser app no longer runs the JSON Schema compiler, because it needs code generation at run time that a strict security policy forbids; the app builds its own pipelines and runs only the graph and setting checks, and the tests check every model preset against the full schema. pyarrow (10 MB) is fetched only for files of 100,000 rows or more; smaller files cache results as compressed pickles. The hosted headers live in `apps/web/public/_headers`, and `vite preview` serves them, so the policy is tried on the built site. See [capabilities.md](../capabilities.md).

## Coverage of library options

Tabular Studio offers a deliberately narrow slice of what pandas and scikit-learn can do, so that every option has a plain explanation, a rule that knows about it, a place in the exported code and a test. Phase 6 widens it in steps, and each option shows the official name of what it runs (`StandardScaler`, `OneHotEncoder`, and so on), so it can be looked up in the library's own documentation.

| Step | What | State |
|---|---|---|
| 1 | Official library names beside every option and model, in the registry, the screens and the Expert settings | done |
| 2 | More preparation: power and quantile scaling, iterative filling, hashing encoder, sine and cosine of cycles (month, weekday, hour), selection by mutual information and by recursive elimination | done; the exported code gives the same scores as the app for each |
| 3 | More models: elastic net, extra trees, AdaBoost, histogram gradient boosting (15 models in all) | done |
| 4 | Searching for settings: grid and random search with cross-validation on the training rows, results ranked on the Model screen | done (grid, random and Bayesian) |
| 5 | The library's own settings for every model, with their library names, in Expert mode | done; a test checks that every setting is used |
| 6 | Combining models: voting, stacking, bagging; LightGBM | done |
| 7 | Encoding that uses the target (`TargetEncoder`), with cross-fitting so the training rows do not leak their own answers | done |
| 8 | Choosing a different scaling for each column | done (filling and encoding were already per column) |
| 9 | Isolation forest for unusual rows, lag and rolling columns, TF-IDF for text columns | done (including the local outlier factor) |
| 10 | Resampling for very uneven classes (SMOTE and similar) | done as templates for the user's own code (imbalanced-learn is not in the browser engine) |
| 11 | CatBoost | not possible today: it is not in the browser engine. LightGBM is, and is built |

| 12 | A window for the user's own Python, with templates and a safe way to run it | done ([own-code.md](../design/own-code.md)) |
| 13 | A data window showing the table after any step, and a version history to look at or go back to | done |

What is left is listed in the [backlog](backlog.md) (B29, B30 to B34, B44 to B47).

**Clean-up after every phase.** When a phase is merged, run `pnpm clean` and then `pnpm clean:yes` (see [CONTRIBUTING.md](../../CONTRIBUTING.md)), so generated data, caches, logs, archives and scratch files never pile up, and check that nothing was written outside the repository folder.

## Improvements worth adding to the design

These come from the review of the docs and would raise the product's value. Items marked **v1** are cheap and should go into the first release.

### Product

| Improvement | Why | When |
|---|---|---|
| **Predict on a new CSV** (upload new rows, download the predictions, all on the device) | This is why people train a model; without it the app ends at a score | v1 |
| **Notebook export (.ipynb)** next to the Python script | Professionals live in notebooks; the node code is plain pandas, so this is cheap | v1 |
| **Guided first project** with a sample dataset and short callouts | Cuts time to first success, serves students | v1 |
| **Project file** (pipeline, settings, run history; no data) that can be shared | Reproducibility and teamwork without moving data | v1 |
| **Data quality summary** card at the end of Tidy (rows, gaps, duplicates, suspicious columns) | Gives a quick sense of the file before modelling | v1 |
| **HTML or PDF report** from the model card | Something to hand to a manager | built ([next-features.md](next-features.md), section 6) |
| **Fairness check**: scores by group for a chosen column | Professionals will ask; easy to add once predictions exist | 1.1 |
| **Time series** task with time-ordered splits | Common real need | 1.2 |
| **Images and text** through a second engine | The long-term differentiator | 2 |
| **Canvas mode** on the same pipeline file | For people who outgrow the wizard | 2 |

### Technical

| Improvement | Why |
|---|---|
| **One registry as the source of truth** for forms, schema, types, validation and docs | Prevents drift across a large design |
| **Contract tests** running the same pipelines in the browser and natively | The single-codebase claim only holds if it is tested continuously |
| **Golden datasets and golden event logs** | Makes rule and event changes safe |
| **Autosave and crash recovery** with a visible "saved on this device" indicator | Browser tabs crash; losing work breaks trust |
| **Local debug log and "copy diagnostics" button** | Support without any telemetry |
| **Memory guard**: estimate memory before loading or training, warn before a crash | The spike showed heap growth is predictable |
| **Strict Content Security Policy and no third-party scripts** | Required for cross-origin isolation anyway, and good for privacy |
| **Lazy loading of heavy packages** and a real loading screen | Warm start was 7.3 s; most of it is avoidable for simple paths |
| **Accessibility and keyboard tests in CI** | Cheaper than retrofitting |
| **Version matrix test**: re-run the fixtures when Pyodide or a library is upgraded | The stack is pinned to a very new Python; upgrades will be frequent |

### Process

1. **Test with real people early**, before phase 5. Five users with their own CSVs will find more than another round of design.
2. **Keep a decision log** for rule thresholds and why they changed.
3. **Review the plan every phase** and cut anything that real use does not support.

## Risks and how to reduce them

| Risk | Reduction |
|---|---|
| Too much built before feedback | MVP above; real users from phase 3 |
| Browser engine too slow for some users | Clear size and time warnings; companion in v1.1 |
| Cross-browser gaps (Safari, Firefox) | Run the spike on both now; show a clear message where unsupported |
| Pyodide and Python 3.14 are new, so libraries may lag | Pin versions; contract tests on upgrade; fall back to a prior stable release if needed |
| Rule thresholds are guesses | Ship few rules; log accept and dismiss rates locally; tune on beta data |
| Leakage mistakes erode trust | Hard validator, leakage tests in CI, and the train-partition profile for post-split rules |
| Design drift between docs, UI and engine | One registry and generated artefacts |
| Local storage is limited or evicted | Visible storage meter, easy project export, persistent storage request |

## Decisions needed

1. Confirm the MVP scope above, or move items in or out.
2. Product name and repository licence.
3. First target users (students, analysts, or ML engineers). It changes the default mode and the wording.
4. Whether to start building now or wait for the Windows, Firefox and Safari results first. Suggestion: start phase 0 now, since none of it depends on those results.
