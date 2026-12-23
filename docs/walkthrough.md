# Tabular Studio walkthrough: how it fits together

This page explains how the project works and why it was built the way it was. It is written to be read start to finish by someone who knows a little programming and a little machine learning, and it points to the code and the design documents for detail. For what the tool does today, see [capabilities.md](capabilities.md). For the design documents in reading order, see [README.md](README.md).

## 1. The idea, and the three problems it has to solve

Tabular Studio lets a person take a CSV or Excel file through a whole modelling project in the browser, without writing code, and without sending the data anywhere. Three problems shape almost every decision:

1. **Honesty.** It is easy to get a flattering score by accident: fill missing values using the whole file, scale on all the rows, or look at the test score and then tweak the model. The tool has to make the honest path the easy one and the dishonest one hard.
2. **Privacy and cost.** Running everything on the person's computer means no server to pay for, no upload, and no account. It also means the machine learning has to run inside a web page.
3. **Understanding.** A no-code tool that hides everything teaches nothing. Suggestions must show their evidence, training must be visible, and everything must be exportable as ordinary code.

## 2. Keeping the test rows sealed

The central promise is that the score on the test rows means something. It is enforced in layers, so that a mistake in one place does not break it.

- **The split comes first and divides the rows into three parts:** training, validation and test (random, class-balanced, by group, or by time).
- **Steps that learn are marked.** In [the step registry](../packages/registry/src/node-types.ts), every step type says whether it `learns` from data: filling with an average, scaling, encoding categories, choosing columns. Steps that do not learn (removing duplicates, dropping a column) can run before the split.
- **The checker refuses a learning step before the split.** The pipeline checker in TypeScript ([graph.ts](../packages/schema/src/graph.ts)) and the Python runner both check this. In [context.py](../packages/nodes-py/src/tabular_studio_nodes/context.py) a learning step that runs before the split raises `LeakageError`. Learning steps are fitted on the training rows only, and the fitted result is applied to validation, test and any new rows.
- **The test rows are never shown.** The Explore screen draws from the training rows. The "data after any step" window refuses to show the test part by design ([preview.py](../packages/nodes-py/src/tabular_studio_nodes/preview.py)). Your own Python code runs in modes (change every part the same way, change the training rows only, or learn from the training rows then change every part) that cannot see test rows to learn from them.
- **Comparing runs uses validation scores only.** The leaderboard has no test column.
- **Opening the test rows is an event.** The Final test screen scores one chosen run once. Every opening is stored with the run (`testAccess`), shown in a log, and a second opening needs a written reason that is saved with it.

Tests in [test_custom.py](../packages/nodes-py/tests/test_custom.py) check that your own code is refused before the split, and that rows it adds in training-only mode never reach new rows.

## 3. Python in the browser

The engine is ordinary Python (pandas, scikit-learn, XGBoost, LightGBM, SciPy) compiled to WebAssembly by [Pyodide](https://pyodide.org) and run in a **Web Worker**, so the page stays responsive. The code that does the work lives in [packages/nodes-py](../packages/nodes-py) and is plain Python that also runs natively. That matters in three ways:

- **One implementation.** The browser and a future local program run the same steps. The [contract tests](../packages/nodes-py/contract) run the same pipelines natively and inside Pyodide and compare the results.
- **Honest exports.** The exported script ([codegen.py](../packages/nodes-py/src/tabular_studio_nodes/codegen.py)) rewrites every step as plain pandas and scikit-learn, and a test checks that it reproduces the app's scores.
- **Stop works.** Python running in the worker cannot be interrupted from outside, so the worker shares memory (`SharedArrayBuffer`) with the page to raise an interrupt, and the training code also checks a cancel flag. Shared memory needs the page to send two security headers (`COOP` and `COEP`), which is why the site must be hosted somewhere that can set response headers ([`_headers`](../apps/web/public/_headers)).

Trade-offs, measured in [the engine experiment](research/spike-results.md): tree models run about 1.2 to 1.8 times slower than native on one thread, a neural network 5 to 7 times slower, and the engine starts in about 7 seconds on the Mac and 20 on a Windows laptop. Some libraries (CatBoost, imbalanced-learn) are not available in the browser. These are the cost of "no server", and [engine-choice.md](architecture/engine-choice.md) explains why it was worth paying.

**Privacy is enforced, not promised.** The site is served with a strict content security policy whose `connect-src` allows only its own origin, with no inline script and no `eval`. Code that runs in the page, including a user's own Python, has no way to send data out. The "your own code" window still shows code from a project file for review before it runs.

## 4. The pipeline: one file that everything agrees on

The screens do not call the engine with ad-hoc arguments. They edit a **pipeline**: a JSON graph of steps (load, split, fill, encode, scale, model, validate) defined by [a JSON Schema](../packages/schema/pipeline.schema.json) and described in [pipeline-schema.md](design/pipeline-schema.md). The wizard builds a straight chain, and a canvas mode could later edit the same file.

Everything else is derived from one place, the [registry](../packages/registry), a set of data files that define every step type and every setting: its type, range, default, when it applies, its help text, and its official name in the library. From the registry come:

- the forms on every screen and the extra fields in Expert mode,
- the JSON Schema and the generated TypeScript types (CI fails if the generated types are out of date),
- validation on the Python side,
- the documentation of settings ([param-definitions.md](design/param-definitions.md)).

Each setting also records **where its value came from** (default, you, or a suggestion), and `null` means "not in use". That is why a screen can say "from a suggestion" beside a value, and why undo is accurate.

## 5. Suggestions: a rule engine you can read

[packages/rules](../packages/rules) holds 32 rules. A rule is a pure function from a snapshot of the project (the file's profile, the training rows' profile, the pipeline, the runs so far) to zero or more **suggestions**. Each suggestion has:

- a message in plain words,
- the **evidence** behind it (the numbers that made the rule fire, shown under "Why"),
- one or more **actions**, each a *patch* of small operations (add a step, change a setting, change a column's role),
- a severity and a stage (which screen it belongs to).

Applying an action runs the patch against the pipeline ([patch.ts](../packages/rules/src/patch.ts)), then the project's choices are rebuilt from the patched pipeline ([apply.ts](../apps/web/src/pipeline/apply.ts)). Because the screens' state is always derived from the pipeline, the screens and the pipeline cannot disagree, and one Undo restores the whole previous state. Applying several suggestions at once combines their patches into a single step.

The thresholds live in [thresholds.json](../packages/rules/src/thresholds.json) and were checked against five public datasets (Iris, Titanic, Telco churn, Adult income, California housing). That audit found rules that were noisy or wrong, and they were fixed. The audit and its method are in [rule-audit.md](research/rule-audit.md), and the thresholds are still guesses for data the audit did not cover.

## 6. A run, from click to result

1. **Build.** The project's choices become a training pipeline ([build.ts](../apps/web/src/pipeline/build.ts)).
2. **Hash.** Every step gets a hash computed from its type, its settings, the hashes of the steps before it, the dataset's key and the engine version ([hash.ts](../packages/schema/src/hash.ts)). The same inputs always give the same hash.
3. **Reuse.** Results are cached under those hashes (as Feather tables in the browser's storage). If you change the model's settings, the steps before it have the same hashes, so they are restored instead of recomputed, and the Train screen shows them as "reused". A hash that no longer matches is how the app knows a run is out of date.
4. **Guard.** Before starting, a memory guard compares the table's size with measured limits and warns if the run is likely to fail ([guard-calibration.md](research/guard-calibration.md)).
5. **Run.** The worker executes the pipeline, streaming **events** (step started, epoch finished, tree grown) back to the page. The Train screen reduces those events into pictures with a plain function ([events.ts](../apps/web/src/training/events.ts)), which is why a stored event log can be replayed later and why the views match what the algorithm really did. See [training-events.md](design/training-events.md).
6. **Record.** The result becomes a **run record** (the pipeline as it was, the hashes, the scores, the log) stored on the device. The Compare screen reads these.
7. **Finish.** Explain, the final test, export and prediction all work from the run's saved model, retrained from its saved settings if the page was reloaded ([finish.md](design/finish.md)).

## 7. The screens and their state

[apps/web](../apps/web) is a React app with one small store per concern (project, runs, engine, UI, dock) rather than one large store. Each of the fourteen screens is a component in [screens/](../apps/web/src/screens) that reads the project, shows choices, and writes them back. A screen unlocks when the one before it is complete ([screens.ts](../apps/web/src/screens.ts)), and the reason a Next button is disabled is computed in one function ([gates.ts](../apps/web/src/state/gates.ts)).

Everything is autosaved in the browser. A **project file** stores the choices (never the data), and opening one with the same data reproduces the work.

Charts are hand-written SVG components ([Graphs.tsx](../apps/web/src/components/Graphs.tsx)), chosen over a chart library after measuring that a 6-second neural-network run produced no main-thread task over 50 ms. Colours come from design tokens, so light and dark themes cannot drift apart, and a test checks the contrast of every text colour in both.

## 8. How it is tested

| Layer | What is checked | Where |
|---|---|---|
| Types and lint | strict TypeScript, ESLint, Prettier | `pnpm check` |
| Front-end logic | rules, patches, hashing, state, project files, graphs, colours | [apps/web/test](../apps/web/test), [packages](../packages) |
| Python steps | every step, training, explaining, exporting, the guard | [packages/nodes-py/tests](../packages/nodes-py/tests) |
| Same results everywhere | pipelines run natively and in Pyodide | [contract](../packages/nodes-py/contract) |
| Golden files | pipelines and training-event logs that must not change by accident | [fixtures](../fixtures) |
| Real data | the rules on five public datasets | [experiments/rule-audit](../experiments/rule-audit) |
| Whole app | sample to exported model in Chromium, Firefox and WebKit; Stop; an empty file | [e2e](../e2e) |
| Accessibility | an axe run on every screen in both themes | found and fixed six problems |

## 9. Decisions worth knowing, and what they cost

| Decision | Why | What it costs |
|---|---|---|
| Run everything in the browser | privacy, no server, no cost | speed, memory limits, some libraries missing |
| One pipeline file | screens, engine, docs and exports cannot disagree | every new feature must fit the schema |
| Rules, not a model, for suggestions | each one can be read, tested and audited | thresholds need tuning by hand |
| Leakage is an error, not a warning | the point of the tool is honest scores | some legitimate-looking orders are refused |
| Plain SVG charts | no dependency, no licence to review | no zoom or huge scatter plots |
| Hash everything, cache by hash | fast re-runs, reliable "out of date" | a changed engine version invalidates the cache |
| A strict security policy | makes the privacy promise real | the page cannot load anything from other sites |

## 10. Where to start reading the code

1. [packages/schema/pipeline.schema.json](../packages/schema/pipeline.schema.json), to see the shape of a pipeline.
2. [packages/nodes-py/src/tabular_studio_nodes/runner.py](../packages/nodes-py/src/tabular_studio_nodes/runner.py) and [context.py](../packages/nodes-py/src/tabular_studio_nodes/context.py), to see how a pipeline runs and where leakage is refused.
3. [packages/rules/src/engine.ts](../packages/rules/src/engine.ts) and one file in [rules/](../packages/rules/src/rules), to see a rule.
4. [apps/web/src/state/run.ts](../apps/web/src/state/run.ts) and [training/events.ts](../apps/web/src/training/events.ts), to follow a run through the page.
5. [apps/web/src/screens/ModelScreen.tsx](../apps/web/src/screens/ModelScreen.tsx), for a typical screen.

## 11. What is not done

The honest list is in [backlog.md](planning/backlog.md). The main gaps: grouping rows (clustering) and time series are not built; very large files are limited by browser memory; Firefox and Windows desktop browsers have had less hands-on testing than Chrome and Safari's engine; and the rule thresholds need more real data.
