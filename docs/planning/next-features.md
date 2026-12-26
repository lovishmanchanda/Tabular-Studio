# Tabular Studio: the next ten features

The plan for what is built after the first release of the site. Companion to [roadmap.md](roadmap.md) (what has been built) and [backlog.md](backlog.md) (every known limit). Status: **started, features 1 to 6 are built**.

## The order

| # | Feature | Size | Needs |
|---|---|---|---|
| 1 | Train several models in one click (**built**) | medium | nothing |
| 2 | Excel files (**built**) | small | nothing |
| 3 | A guided first project, with more samples (**built**) | medium | nothing |
| 4 | Why this prediction? (**built**) | medium | nothing |
| 5 | An adjustable cut-off for yes/no models (**built**) | medium | nothing |
| 6 | A report to share (**built**) | medium | 4 and 5, so it can include them |
| 7 | Live training views for more models | medium | nothing |
| 8 | Finding groups (clustering) | large | nothing |
| 9 | Companion app (GPU, all cores, big files) | very large | a security review |
| 10 | ONNX export | medium, uncertain | easier after 9 |

The companion comes after 7 and 8 because it has to run everything the browser engine runs. Building those first means the connection between the page and the companion is designed once.

**Checkpoint after 3.** The site is then much easier for a newcomer. That is the moment to watch about five people use it with their own files (B36), and to change the rest of this list if they point somewhere else.

## How each one is built

Each feature gets its own branch and pull request (6 and 9 get more than one if they grow). Each is done when:

- the Python and TypeScript tests cover it, and `pnpm check` passes;
- the exported script gives the same answer as the app, wherever the feature changes a prediction;
- it has been tried in the browser in both themes, in Guided and Expert mode;
- no step reads the test rows before the final test;
- [capabilities.md](../capabilities.md), the README and the backlog say what is now true.

## 1. Train several models in one click

**Built.** A card on the Model screen lists the models that suit the task, each with a tick box and an estimate of its time. Six quick ones that work differently are ticked to begin with. One press trains them in turn, and the Train screen shows the list filling in with scores and the best so far.

- `apps/web/src/training/several.ts` calls the existing training code once per model, on the choices as they were at the start. Every model becomes an ordinary run, so Compare, Explain and Export needed no new code.
- The memory and time guard checks each model first. One that is too slow for the file cannot be ticked, and says why.
- A new constant guess (the average, or the most common class) is included, so a weak model is easy to spot.
- Models that lean on the size of the numbers (a neural network, say) get a warning when the columns are not scaled, with a button that scales them. It uses the same rule as the Suggestions panel.
- An identical earlier run is reused. A model that fails does not stop the others. Stop, a crashed engine or another file ends the list.
- Compare marks a run as out of date only when the data steps before the model changed. Before, every run of another model was marked.

**Changed from the plan.** The Train screen does not jump to Compare by itself: it shows the ranking, and Next opens Compare.

**Known limit.** Trying many models on the same validation rows makes the winner look slightly better than it is. The screen says so and points to the final test.

## 2. Excel files

**Built.** The Data screen and "Predict for new rows" take `.xlsx`, `.xlsm`, `.xlsb`, `.xls` and `.ods` files. The first sheet that is not empty is opened, and a file with several sheets lets the person choose.

- A sheet is turned into the text its CSV copy would hold, and the existing loader reads that (`spreadsheet.py`). So a sheet and its CSV give the same table, and no later step had to change. Tests compare the profile, the scores, the predictions and the exported script.
- The kind of file is told from its content, not its name.
- The column names are found under a title or a note, and blank rows and columns are dropped.
- The reader (`python-calamine`, under 1 MB) is downloaded only when a spreadsheet is opened.
- A model built from a CSV can predict for a spreadsheet, and the other way round.

**Found on the way, and fixed.** Opening a project file and adding its data again reset the column roles, the tidying and the split. They are now kept when the columns are the same, and the file is read with the saved settings.

**Known limits.** Merged cells keep their value in the first cell only. Text that looks like a number is read as one, as in a CSV. JSON and Parquet are left for later.

## 3. A guided first project, with more samples

**Built.** "Show me how" on the start page opens a sample with a guide. Every screen gets a short explanation and the one thing to do now, and that button is outlined. Help switches the guide on or off at any time.

- All the tips are in `apps/web/src/state/guide.ts`. What is left to do is worked out from the project, with the same rules that decide when a screen is finished, so the guide also works on a person's own file.
- The guide points at a button by name (`data-guide-for`), and a test checks that every name exists on a screen and has a style.
- Two new made-up samples, written by `fixtures/data/generate.py`: customers who leave (a category), and delivery times in a messy file (a number).
- A browser test knows nothing about the app and only presses what the guide points at. It has to reach a tested model on both samples.

**Found on the way, and fixed.** "Apply all suggested" on the Tidy screen kept only the last fix when there were several.

**Still open.** Whether a newcomer gets to a tested model in under five minutes has not been timed with a real person (B14).

## 4. Why this prediction?

**Built.** On Explain, each row the model got most wrong has a "Why?" button, and the what-if form has one for its answer. Bars show how far each column pushed the answer up or down from the usual one.

- `attribution.py` estimates Shapley values: it turns ordinary training rows into the chosen row one column at a time, in random orders, and averages how far the answer moves. The pushes always add up to the difference between this answer and the usual one.
- It works in the columns of the file and sends the mixed rows through the same preparation as new rows. So one method covers every model, and encoded or combined columns need no mapping back.
- It is tested against answers worked out exactly (a straight line, and every order of three columns that work together), and runs on every model in the app.
- Only rows the scores on Explain come from can be asked about. The test rows stay sealed.

**Found on the way, and fixed.** After duplicate rows were removed, Explain could no longer tell which row of the file a mistake was, so it left out the original values. The line number was also wrong when rows above the column names were skipped.

**Changed from the plan.** XGBoost's own exact values are not used as the check, because they answer a slightly different question. The exact cases above are used instead.

**Fixed after the release.**
- A date that was split into parts and then left out had no bar, so the usual answer was wrong as well. The columns that a preparation step reads now count: in "Why?", in the what-if form, and in what a new file must have.
- "Why?" could explain a row of another file, opened after the model was trained. A model is now only used with its own file, read in the same way.
- Your own code that sorts rows put answers beside the wrong rows, in predictions, the bundle and "Why?". The app now follows where each row went ([own-code.md](../design/own-code.md)).
- The what-if form showed "yes" but sent "no" for yes/no columns, and did not know the values of a yes/no column with empty cells.
- More than 12 clear columns: the ones not drawn are now counted, with their push together.

**Known limits.** It shows what the model used, not what causes the result in real life, and the screen says so. A model with columns made from the rows above (lag, rolling average) is refused with the reason.

## 5. An adjustable cut-off for yes/no models

**Built.** For a two-class model, Explain has a slider under "Right and wrong calls". Moving it updates the confusion matrix, false alarms, missed rows, precision, recall and F1 at once. Giving each kind of mistake a cost suggests a cut-off.

- The engine sends the score and the true class of every validation row once (`cutoff.py`). The page sorts them and counts from there (`apps/web/src/finish/cutoff.ts`), so a move never waits for the engine.
- "Use this cut-off" keeps it with the run. The final test, new predictions, the what-if form, the bundle, the script, the notebook and the model card then follow it. Tests compare the app with the script and the bundle at a chosen cut-off.
- "Why this answer?" in the what-if form explains the answer given at the chosen cut-off, so the two never disagree.
- Without a chosen cut-off the model answers as it always did, and the exported code is the same as before, character for character.
- It is chosen on validation rows only. When the split kept none, there is no slider.
- Once the test rows were opened for a run, another cut-off needs a written reason. The run is then tested again at the new cut-off, and that goes into the log.
- A support vector machine gives a distance and not a probability. The slider then says "score" and runs over that model's own range. Hard voting gives neither, so it has no slider.

**Fixed after the release.** A cut-off, name or note saved while the final test was running was overwritten when it finished. A what-if answer still on its way could appear under a new cut-off's rule.

**Added on the way.** With a chosen cut-off, the final test also shows precision and recall, and the validation scores beside it are the ones at the same cut-off.

**Known limits.**
- Compare still ranks every run at the model's own cut-off, so the models are judged alike.
- "Where it fails" and the importance bars also describe the model at its own cut-off.
- The slider moves in steps of 0.01, which is coarse when a class is so rare that every probability is close to 0.
- A cut-off chosen on few validation rows is partly luck.

## 6. A report to share

**Built.** "Download the report" on Export makes one HTML file: the result in a plain sentence, what the model relies on, how well it does with its graphs and cut-off, the final test with its log, the limits, and then how it was made: the data, the steps and the models tried. Printing it from the browser makes a PDF.

- The page is drawn with the app's own graphs and tables, turned into text (`apps/web/src/report/`). The part of React that does this is loaded only when the button is pressed.
- The styles are inside the file. The rules the graphs need live in `styles/charts.css`, which the app and the report share. There are no scripts, nothing is loaded, and a policy inside the file forbids both.
- The steps and the limits come from the engine, from the code that writes the model card.
- The models tried are the runs that predict the same column of the same file. One whose data was prepared, or which was checked, in another way says so.

**Privacy.** Without the tick box, no value from a single row is in the file: no table of the biggest mistakes, no explained answer, no graph with a dot for each row, no smallest or largest value of a column. Checking this found three leaks before the release:

- the "rare class" limit also ran for whole-number targets, and named one person's value. The model card had the same fault;
- columns made from words or by your own code carry words of the cells in their names, so the report names them after the column they come from;
- the answer for the row with the biggest mistake, beside the graph of mistakes, gave the real value away. That is why the explained answer needs the box.

**Fixed on the way.** The model card took its row counts from the split that is open now. It now uses the ones the model was trained with.

**Known limits.**
- With very few validation rows, an average is close to a single row's value.
- The graph of mistakes shows how big the largest mistake was, though not for which row or value.
- The names of classes are always in the report. When the classes themselves are private, it should not be shared.
- The biggest mistakes and the explained answer are at the model's own cut-off, as on Explain.

## 7. Live training views for more models

**What the user sees.** The models that show nothing today get a picture that matches what they really do.

| Model | View |
|---|---|
| LightGBM, histogram gradient boosting | the loss after every round, as for XGBoost |
| AdaBoost | the score as each small tree joins, and how much each one counts |
| Bagging | the score as models are added |
| Voting, stacking | each member's score as it finishes, then the combined one |
| Nearest neighbours | a map of the rows, and the neighbours that decide a chosen row |
| Support vector machine | the same map with the rows that hold the boundary marked |
| Naive Bayes | a bell curve for each class and column |

**How.** The first five reuse the existing event stream and charts. The last three need one new view, a flat map of the rows made with PCA, which feature 8 also uses.

**Watch for.** A flat map loses detail, so it is labelled as a simplified picture. As with today's views, a test checks that watching a model train does not change the result.

## 8. Finding groups (clustering)

**What the user sees.** The "find groups" goal works from start to finish: choose columns, get help choosing how many groups, see the groups on a map, read what makes each one different, name them, and download the file with a group beside every row.

**How.**
- The design exists in [clustering-variant.md](../design/clustering-variant.md), and K-means, DBSCAN and hierarchical clustering already run in the engine. The missing parts are the screens, trying several numbers of groups, the group descriptions, the exported code and the rules.
- Built in three parts: columns, model and training; then descriptions, names and the map; then the stability check, export and rules.

**Watch for.** There is no right answer to score against. The app says when the groups are weak and does not name a single winner across methods.

## 9. Companion app

**What the user sees.** A small program they install and start. The site then shows "Connected", with memory in use and the processor or graphics card to use, and a choice when there are two. Training runs on the computer itself, outside the browser. The site still works without it.

**How.** The design is in [companion.md](../design/companion.md). It is built in this order, and stops if the first part fails:

1. **Test the connection.** Can the live site reach a program on the same computer in Chrome, Edge and Safari, on Mac and Windows, and what does the browser ask the user? This has never been tried.
2. **Processor version.** Pairing with a code, sending the file, running the same Python steps with every core, live events, Stop.
3. **Graphics cards.** XGBoost on NVIDIA first, with a fallback to the processor. Then the memory bar and the choice of device.
4. **Big files** read straight from disk.
5. **Security review**, then publishing it as a Python package.

**What to expect.** Measured so far: a random forest was about 5 times faster than in the browser using every core of the Mac, and XGBoost about 2.2 times faster on the RTX 4060 than on that laptop's processor. scikit-learn models do not use a graphics card, so most models gain from the extra cores and not from the GPU.

**Decisions it forces.**
- The site's security policy allows connections to its own address only. It has to allow this computer's address too, and "the page cannot send your data anywhere" has to be reworded to stay true.
- The design says the companion never accepts code, but the app now has "Your own code" steps. Outside the browser those could read any file. The first version refuses them.

## 10. ONNX export

**What the user sees.** A model file that other languages and tools can run without Python.

**How.** The usual converter is not in the browser engine. Two routes are tried on a small model before choosing:

- **Write the file in the browser** for linear models, trees, forests, boosting and the neural network. Everyone could use it, but it is more code to maintain.
- **Convert outside the browser**, in the companion or with a small script added to the bundle. Less code, but it needs Python once.

**Watch for.** The preparation steps (filling, encoding, scaling) have to be in the file too, or people get wrong answers from raw data. Steps that cannot be converted, such as the user's own code, are refused with the reason. A test compares the ONNX answers with the app's.

## What the maintainer has to do

| When | What |
|---|---|
| Every feature | review and merge the pull request |
| 3 | find someone who has never seen the app, and time them |
| 9 | turn on the Windows laptop with the RTX 4060 for testing, and open a PyPI account before publishing |

## Not in this plan

Time series, images and text, accounts, and a drag-and-drop canvas. They stay in the backlog.
