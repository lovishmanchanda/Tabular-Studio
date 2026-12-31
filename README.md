<p align="center"><img src="brand/tabular-studio-mark.svg" alt="" width="88"></p>

# Tabular Studio

[![CI](https://github.com/lovishmanchanda/tabular-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/lovishmanchanda/tabular-studio/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

**Train and check machine learning models from a CSV or Excel file, step by step, in your browser. Your data never leaves your computer.**

### [Try it live: tabular-studio.lovishmanchanda.dev](https://tabular-studio.lovishmanchanda.dev)

Open it on a computer in Chrome or Edge and press **Show me how**: a guide leads you from a file to a tested model, one step at a time. Nothing is uploaded: the Python engine runs inside your browser tab.

Tabular Studio does what people usually do in a notebook: load a CSV or Excel file, clean it, prepare the columns, train models, compare them, look at what the best one relies on, test it once on rows it has never seen, and take the model and the code away. It is a website with no account and no server behind it. Python (pandas and scikit-learn) runs inside the page, so nothing is uploaded.

<p align="center">
  <img src="docs/images/start-dark.jpg" alt="The Tabular Studio start screen in the dark theme" width="48%">
  <img src="docs/images/split-light.jpg" alt="The Split screen in the light theme, with the validation and test parts kept apart" width="48%">
</p>

## What makes it different

- **It protects you from fooling yourself.** Anything that learns from data (fill values, categories, scaling) learns from the training rows only, and the pipeline checker refuses a step that learns before the split. The test rows are opened once, every opening is logged, and a second look needs a written reason. See [how the test rows stay sealed](docs/walkthrough.md#2-keeping-the-test-rows-sealed).
- **Suggestions come from rules you can read.** There are no hidden models deciding what to do next. Each of the 32 rules shows the numbers behind it, and you can preview, apply, undo or dismiss any suggestion. See [the rule engine](docs/design/rule-engine.md).
- **Training is shown as it happens.** Neural-network layers, tree growth, forests and boosting each have a live view that matches what the algorithm really does.
- **It is private by design.** The page cannot send your data anywhere: a strict content security policy allows connections to its own origin only.
- **Nothing is a black box on the way out.** Export the trained model, a plain pandas and scikit-learn script that reproduces every step, a notebook, a model card, and a one-file report to share.

## A tour

<table>
<tr>
<td width="50%"><img src="docs/images/explore-graphs-light.jpg" alt="The Explore screen showing how the number columns relate as a grid"><br><sub><b>Explore.</b> A choice of graphs, drawn from the training rows only.</sub></td>
<td width="50%"><img src="docs/images/train-light.jpg" alt="The Train screen showing the steps of a run and the weight of each column"><br><sub><b>Train.</b> Every step of the run, and what the model learned.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/compare-light.jpg" alt="The Compare screen with a leaderboard and a bar chart of every run"><br><sub><b>Compare.</b> Runs ranked on validation rows, never on the test rows.</sub></td>
<td width="50%"><img src="docs/images/explain-dark.jpg" alt="The Explain screen showing which columns the model relies on and predicted against actual"><br><sub><b>Explain.</b> What the model relies on, and where it fails.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/images/final-test-dark.jpg" alt="The Final test screen showing the test score beside the validation score, with a log of who opened the test rows"><br><sub><b>Final test.</b> One honest score with a range, and a log of every time the test rows were opened.</sub></td>
</tr>
</table>

## The workflow

Fourteen screens, in order, each unlocking when the one before it is done. **Guided** mode keeps the choices few; **Expert** mode shows every setting under its official library name.

Project, Data, Target, Tidy, Split, Explore, Missing values, Features, Model, Train, Compare, Explain, Final test, Export.

What it does and cannot do today, with the full model list, is in **[docs/capabilities.md](docs/capabilities.md)**.

## What is in it

- **19 models** for predicting a number or a category, from linear and logistic regression through forests, boosting (including XGBoost and LightGBM) and a neural network, to combined models (voting, stacking, bagging). Settings use the same names as the libraries.
- **A guide for a first project** that explains each screen and outlines the one thing to press next. It works on your own data too.
- **CSV and spreadsheets** (`.xlsx`, `.xlsb`, `.xls`, `.ods`): pick the sheet, and titles above the table are skipped for you.
- **Try several models in one click**, ranked on validation rows, with a constant guess as the bar to beat.
- **Why this prediction?** Pick a row, or type one, and see how far each column pushed its answer up or down. It works for every model.
- **Searching for good settings:** grid, random and Bayesian search, scored by cross-validation on the training rows only.
- **Your own Python** for the table (to oversample a rare class, say) in three modes that cannot leak test rows, with the data shown after every step and a version history you can go back to.
- **A cut-off you can move** for yes/no models: see false alarms and missed rows change at once, or let the cost of each mistake suggest one. The final test, the predictions and the exports follow it.
- **A report to share:** one HTML file with the data, the models tried, the graphs, the final score and the limits. Values from your rows stay out of it unless you ask for them.
- **Graphs:** spread, scatter, correlation grid and per-class boxes before training; mistakes, ROC and precision-recall curves, and per-class scores after it.
- **Light and dark themes**, keyboard use, and an accessibility check on every screen.

## How it works

```mermaid
flowchart LR
  subgraph Browser["Your browser tab"]
    UI["React screens<br/>(TypeScript)"] --> Rules["Rule engine<br/>(suggestions)"]
    UI --> Pipe[("Pipeline<br/>a JSON graph of steps")]
    Pipe --> Client["Engine client"]
    Client --> Worker["Web Worker"]
    Worker --> Py["Python in WebAssembly<br/>pandas, scikit-learn, XGBoost"]
  end
  Py -. "no network access" .- Out(("Nowhere"))
```

The screens never touch the data. They edit a **pipeline** (a graph of steps checked against a JSON Schema) and ask the engine to run it. The engine is the same Python code the exported script uses, running in a Web Worker so the page stays responsive and Stop works. Every result is cached under a hash of the data, the settings and the engine version, so changing one step re-runs only what depends on it. The longer story, with the reasoning behind each choice, is in the **[walkthrough](docs/walkthrough.md)**.

## Run it

You need Node 20.11 or newer. The Python engine for the browser is downloaded for you the first time.

```bash
git clone https://github.com/lovishmanchanda/tabular-studio.git
cd tabular-studio
npm install -g pnpm@12.18.0     # or see CONTRIBUTING.md to keep pnpm inside the folder
pnpm install
pnpm dev                        # opens the app at http://localhost:5173
```

The first start downloads the Python packages the browser engine needs (about 40 MB, once). Use a recent Chrome or Edge on a computer for the best experience.

## Quality

- **Over 660 TypeScript tests** (types, rules, state, graphs, project files) and **over 420 Python tests** (every step, training, explaining, exporting), run on every pull request.
- **Contract tests** run the same pipelines natively and inside Pyodide and compare the results.
- **Browser tests** (Playwright) drive the whole flow from a sample to an exported model in Chromium, Firefox and WebKit. An accessibility check (axe) found and fixed problems on every screen.
- **The rules were audited on real data:** five public datasets, which led to new rules and fixes. See [the rule audit](docs/research/rule-audit.md).
- **Types and strict checks:** the whole front end is strict TypeScript; the pipeline format is defined once in a JSON Schema, and the types are generated from it.

```bash
pnpm check                       # links, types, lint, format and the TypeScript tests
python -m pytest packages/nodes-py   # the Python tests
```

## Built with

TypeScript, React and Vite for the screens; Zustand for state; plain SVG for every chart; Python 3.14 with pandas, scikit-learn, XGBoost, LightGBM and SciPy through Pyodide in a Web Worker; JSON Schema for the pipeline; Vitest, pytest and Playwright for tests; GitHub Actions for CI. The decisions and the reasons for them are in [docs/architecture/tech-stack.md](docs/architecture/tech-stack.md) and [docs/architecture/engine-choice.md](docs/architecture/engine-choice.md).

## Status and honest limits

Tabular Studio is a working tool, not a finished product. It has been built and tested on one Mac, with a shorter run on a Windows laptop.

- It predicts a number or a category. Grouping rows (clustering), time series, and images or text are planned but not built.
- Very large files are limited by the browser's memory; a guard warns before a run that is likely to fail. An optional local companion for speed, GPU and large files is designed ([docs/design/companion.md](docs/design/companion.md)) but not built.
- Firefox, and a real Windows desktop browser, have not been tested by hand. On a phone it works but asks you to use a computer.
- Everything known to be unfinished, with when it will be dealt with, is in **[docs/planning/backlog.md](docs/planning/backlog.md)**.

## Where things are

| Path | What it holds |
|---|---|
| [apps/web](apps/web) | The React application |
| [packages/nodes-py](packages/nodes-py) | The Python steps: profiling, preparing, training, explaining, exporting |
| [packages/rules](packages/rules) | The rule engine and its 32 rules |
| [packages/registry](packages/registry) | Every step and setting, defined once as data |
| [packages/schema](packages/schema) | The pipeline JSON Schema and its generated types |
| [packages/engine-client](packages/engine-client) | The interface between the screens and the engine |
| [docs/](docs/README.md) | Design documents, decisions, research and the roadmap |
| [experiments/](experiments) | The engine experiment, the rule audit and the memory-guard calibration |

## More

[Walkthrough](docs/walkthrough.md) · [Capabilities](docs/capabilities.md) · [Roadmap](docs/planning/roadmap.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Licence

[MIT](LICENSE)
