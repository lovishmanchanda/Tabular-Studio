# Tabular Studio: backlog, known limits and future work

Everything that is known to be unfinished, imperfect or untested, in one place, with when it should be dealt with. Companion to [roadmap.md](roadmap.md), which says what each phase builds. This file is updated at the end of every phase: items are added as they are found and removed (with a note in the phase's progress entry) when they are done.

**When** uses the roadmap phases: 5 Harden, 6 Beta, **v1.1** and **v2** for after the first release, **ask** for a decision the maintainer has to make first.

## 1. Known limits and problems found while building

| ID | Item | Why it matters | When |
|---|---|---|---|
| B01 | **Engine start-up is about 20 s on the Windows laptop** (7 s on the Mac). The cause is not isolated: Windows Defender scanning the Pyodide files is the main suspect, headless browsers and the CPU are others. | The first thing a Windows user sees is a long wait. | 6 (the laptop was not reachable on 2026-12-01; repeat the load test, with and without a Defender exclusion, in a normal window) |
| B05 | **Storage housekeeping is partly done:** the page asks the browser not to clear its saved work, shows a warning from 80% of the quota, and warns when a second tab is open. Still missing: a storage meter you can open, a way to see what takes the space, and safe merging of two tabs' saves. | Browsers can still evict data; two tabs can still overwrite each other if the warning is ignored. | 5 |
| B06 | **The guard is calibrated on the Mac only.** Memory and time were measured in the engine's runtime on tables up to 1,000,000 rows by 10 columns ([guard-calibration.md](../research/guard-calibration.md)); not yet on Windows, on wider tables, or in a browser tab. | Warnings may be off on other machines. | 6 (repeat on Windows: `experiments/guard-calibration/run.sh`) |
| B07 | **The visualisation level cannot change during a run**, and pause and resume do not exist. | Minor, but the design listed both. | v1.1 |
| B08 | **Clustering has no screens** (grouping rows shows "arrives later"), and nine models have no live view: nearest neighbours, support vector machine, naive Bayes, AdaBoost, histogram gradient boosting, LightGBM, bagging, voting and stacking. | Planned: features 7 and 8 in [next-features.md](next-features.md). | v1.1 |
| B09 | **Events not built:** `projection_ready`, activations, heartbeat, `artifact_ready`, and live views for nearest neighbours, support vector machines and naive Bayes. The stored log is capped at 1 MB per run. (Real rows after each step are built: click a step on the Train screen.) | Part of the original idea (live 2D projections) is still missing. | v1.1 |
| B10 | **Rules not built (32 are built):** D02, D05, T02, T03, T05, T06, C03, C13, S03, S04, S05, M02, M03, M06, M07, M08, R02, R04, R08 and the clustering rules K01 to K12. | Waiting for real data to show which matter. | 6 (decide from beta) |
| B11 | **Explore has no "explore all rows" switch** for Expert mode, and profiles are kept for three points only (the file, the training rows after the split, the output of the last step), not per step. | Open design questions in [rule-engine.md](../design/rule-engine.md). | ask |
| B12 | **Undo history lives for one visit.** It is not saved with the project, and runs are not part of the project file. | A project file moved to another computer has no run history. | 5 (decide), v1.1 |
| B13 | **Small interface problems still open:** curves of different kinds (loss against score) are not overlaid on the Compare screen; the phone layout is usable but not designed (a notice asks people to use a computer). (The bottom bar, the top bar on small screens, wide tables, the docked windows, the model list and the step labels were fixed after a full screen review in December 2026.) | Polish. | v1.1 |
| B14 | **Nobody has timed a first-time user.** The guide ("Show me how") leads from the start page to a tested model, and an automatic test follows it on two samples, but no newcomer has tried it. | The goal is a first model in under 5 minutes without help. | 6 (with real people) |
| B15 | **Explain and export limits:** the worst-predicted rows now show their row in the file and their original values (found by running the early steps again with each row numbered), but not when a later step changed the explained rows. Permutation importance uses up to 1,500 rows. The what-if form has no date picker. | Slightly noisy importance on big files. | v1.1 |
| B16 | **The model bundle is a Python pickle**, which runs code when opened, and needs the same library versions it was made with. The browser also saves result-cache entries as pickles in its storage. Both are stated in the bundle's README; only the page's own origin can write the cache, and the content security policy now forbids inline script and eval on that origin. | A hostile script on the site's origin could plant a cache entry. | v1.1 (consider a data-only bundle format or ONNX) |
| B17 | **Each saved cache entry carries what all earlier steps learned**, so a big learned object (for example a nearest-neighbour imputer, which stores its training rows) is stored once per later entry. | Wasted storage in rare pipelines. | 5 |
| B19 | **The test log lives in the run records in browser storage.** Clearing storage clears it, and a project file does not carry it. Code export covers regression and classification only, and the bundle cannot predict for clustering. | The honesty log is only as strong as the browser's storage. | 5 (decide whether the project file should carry it), v2 (clustering) |

## 2. Not tested yet

| ID | Item | When |
|---|---|---|
| B20 | **Firefox:** Playwright's Firefox would not start on the Mac used for development (macOS 27 beta, "Could not find profile folder"), so Firefox is untested. Safari's engine (WebKit) passes the end-to-end tests. Firefox has no File System Access API, which the app does not need. | 6 (try on another machine or after a Playwright update) |
| B21 | **Chrome and Edge in normal windows on Windows.** All Windows runs were headless, over SSH. | 5 |
| B22 | **Repeated timings:** each Windows timing was run once (load three times), not five. The Windows power mode setting could not be verified from the command line. | 5 |
| B23 | **End-to-end tests run in Chromium and WebKit** (`pnpm e2e`: headers, start-up, the whole flow to export, Stop, an empty file). They need the browsers installed once; Firefox is B20. | 6 |
| B24 | **Real datasets:** the rule audit on Iris, Titanic, Telco churn, Adult income and California housing was done ([rule-audit.md](../research/rule-audit.md)) and led to three new rules and five fixes. Still untested on real data: the loss-curve rules (R05, R07), R10 and R11, time-based and grouped splits. | 6 (rest) |
| B29 | **The settings search stays on the Model screen**: it searches one model at a time and does not yet compare many models at once. | A search across models needs a different screen. | v1.1 |
| B30 | **Some settings of the libraries are still not offered**: for example class weights as numbers, custom kernels, warm starts and monotonic constraints. Every model now shows its main settings and most of the library's own. | Added on request. | v1.1 |
| B31 | **Combined models use their members' usual settings.** A member cannot be tuned inside a voting or stacking model, and the final model in stacking is fixed (logistic or ridge). | Keeps the member list simple. | v1.1 |
| B32 | **Leave-one-out and other target-aware encoders** are not built (target encoding is). | Target encoding covers most uses. | v1.1 |
| B33 | **Column-by-column choices** exist for filling, encoding and scaling. Outlier methods are still chosen per column or for all number columns together. | Enough for most files. | v1.1 |
| B34 | **Not built:** SMOTE as a built-in step (a template for your own code is included; imbalanced-learn is not in the browser engine), CatBoost (not in the engine), word embeddings for text. | Each needs a library the browser engine does not have, or a hand-written version. | v1.1 |
| B25 | **Reproducibility across engines:** the reproduce check exists (Expert mode on Export) and counts scores equal to nine digits as identical, but a run moved from the browser to the companion is `approx`, so that tolerance needs choosing. The dataset hash is SHA-256, and its speed on a 1 GB file is unknown. | v1.1 (companion) |
| B27 | **Phase 4 on other machines and files:** Explain, the final test, the exports and predictions were only run on the Mac in Chrome, on the 600-row samples. Nothing was timed on a big file (permutation importance, the bundle and the code export all grow with size), the downloads were captured rather than saved, and Firefox, Safari and Windows were not tried. | 5 |
| B26 | **Accessibility:** an axe run found and fixed six problems; every screen is clean in light and dark themes (Expert mode on Data and Model too). Not done: a screen-reader pass on the live training status, and checking text contrast on the live charts. | 6 |
| B48 | **Dates with the day first** (13/02/2026) can make training fail when they are split into parts. | Common outside the US. | next |
| B49 | **Opening another file while several models train** can, if both files have the same columns, save a model trained on the new file under the old one. Found by reading the code, not reproduced. | Rare, but the record would be wrong. | next |
| B50 | **Training fails on very small parts** with a technical message ("Out of range float values are not JSON compliant"), for example a number model with one validation row, or 40 classes with a random split. | A score that cannot be worked out is sent as it is. Seen with test data. | next |
| B51 | **A yes/no target with empty cells** (True, False and blanks) makes training crash after the empty rows are removed (`_confusion` in `explain.py`). Reproduced in native Python, not in the page. | A common kind of file. | next |
| B52 | **Explain on small windows:** scrolling over the list of steps can move the whole page into blank space, because of hidden text in the "Where it fails" table, and at phone width the "More graphs" picker is wider than its card. | Seen by looking, not measured. | next |

## 3. Later phases, already in the roadmap

Listed so nothing is lost; the detail is in [wizard-screens.md](../design/wizard-screens.md).

| ID | Item | When |
|---|---|---|
| B35 | **Decision log** for rule thresholds and why they changed. | 6 |
| B36 | **Five real users with their own files** before release. | 6 |

## 4. After v1

Local companion (speed, GPU, big files; CUDA gave XGBoost a 2.2× speed-up on the RTX 4060 laptop), clustering screens, tuning sweeps and replay of old runs, fairness check, time series, images and text through a second engine, canvas mode, sharing, ONNX export.

## 5. Housekeeping the maintainer should decide on

| ID | Item |
|---|---|
| B40 | **The SSH key for the Windows laptop** is still authorised (`C:\ProgramData\ssh\administrators_authorized_keys`). Remove it when the Windows work is finished. The private key is in `.local/ssh/` on the Mac, which git ignores and `pnpm clean` keeps. |
| B41 | **Shared caches outside the project folder** (npm's and conda's) were not touched, because other projects may use them. `npm cache clean --force` and `conda clean --packages` would clear them. |
| B42 | **Before release:** a dependency licence check, a review of the companion's security (see [companion.md](../design/companion.md)), and putting the hosted site behind a host that reads `apps/web/public/_headers` (Netlify and Cloudflare Pages do) or copying those headers into the host's settings, with gzip or brotli compression on. Done: the content security policy, the other security headers and cache rules. The dependency audit finds one moderate issue in a development-only package (`minimatch`, through ESLint), which is not shipped. |
| B43 | **Wording and naming:** a style guide for suggestion messages, and a rename check if the product name ever changes (it appears in one place in the root package and the README). |
| B44 | **The code editor has line numbers and marks the line of an error, but no colouring or completion.** | A code editor library would add size to the page. | v1.1 |
| B45 | **A code step is stopped after a time limit (120 seconds by default)** but only between Python statements: one long call into numpy or scikit-learn cannot be interrupted until it returns. | The Stop button still works for those. | v1.1 |
| B46 | **Versions keep choices, not data.** Going back runs the steps again, from the cache where it can. The data window shows the first 200 rows and 60 columns of a step, and cannot show the test rows by design. | Keeps the saved project small and the test rows sealed. | decide with users |
| B47 | **Code steps in the Compare and Export screens** are listed as steps, but a run does not say which version of the code it used. | The run record holds the whole pipeline, so it can be found, but not named. | v1.1 |
