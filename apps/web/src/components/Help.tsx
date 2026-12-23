import { useEffect, useRef } from 'react';
import { useUi } from '../state/ui';

/** Plain answers to the questions a first-time user has. Kept short; the design docs have the rest. */
export const HELP: { title: string; body: string }[] = [
  {
    title: 'What happens, in order',
    body: 'You add a CSV or Excel file, say what to predict, tidy it, and split the rows into three parts. You prepare the columns, train a model, compare runs, look at what the best one relies on, test it once, and export it. Each screen unlocks when the one before is done.',
  },
  {
    title: 'Training, validation and test rows',
    body: 'Training rows are what the model learns from. Validation rows are used to compare models and settings, so they are looked at often. Test rows are kept sealed until the end and used once, so the final score is an honest guess of how the model will do on new data.',
  },
  {
    title: 'Why the split comes first (leakage)',
    body: 'Fill values, categories and scaling are worked out from the training rows only. If they used the test rows, information would leak from the test into the model and the score would look better than it is.',
  },
  {
    title: 'Overfitting',
    body: 'A model that scores much better on the rows it learned from than on validation rows has memorised details instead of learning patterns. Simpler settings, more rows, or stopping earlier usually help.',
  },
  {
    title: 'The scores',
    body: 'RMSE and MAE are the typical size of the error, in the units of what you predict (lower is better). R² is the share of the variation explained (1 is perfect). Accuracy is the share of rows called right. F1 balances finding the rare class against false alarms. ROC AUC says how well the model ranks the right rows first.',
  },
  {
    title: 'Suggestions',
    body: 'The Suggestions button shows next steps worked out from fixed rules, each with the evidence behind it. You can preview what one would change, apply it, undo it, or dismiss it.',
  },
  {
    title: 'Guided and Expert',
    body: 'Guided explains each screen and shows the main settings. Expert shows every setting, opens any screen whose needs are met, and adds tools such as the pipeline JSON and the reproduce check.',
  },
  {
    title: 'Your data and your work',
    body: 'The file is read on this computer and is never uploaded. Your work is saved in this browser as you go. Save project file keeps your choices (not the data) as a file you can open later with the same data. Clearing the browser’s site data clears the saved work.',
  },
  {
    title: 'Your own code, and going back',
    body: 'In Expert mode the Code button opens a place to write Python for the table, for example to oversample a rare class. It runs in your browser on your data, with no network, and cannot see the test rows. The Data and versions button shows the data after any step, with new and changed columns marked, and lists every change you made so you can look at the data as it was or go back to it. The test rows are never shown there.',
  },
  {
    title: 'If something looks stuck',
    body: 'The first model that needs the modelling library downloads about 20 MB once; a line at the top says so. Stop ends a run, and the page is ready again. If a screen shows an error, it names the code and what to try; reloading the page keeps your saved work.',
  },
];

/** The help panel: a native dialog, so Escape closes it and focus stays inside while it is open. */
export function Help({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { guide, setGuide } = useUi();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="help" aria-labelledby="help-title" onClose={onClose}>
      <div className="help-head">
        <h2 id="help-title">Help</h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="help-body">
        <section>
          <h3>New to this?</h3>
          <p>The guide explains each screen and points at what to do next, on any data.</p>
          <button
            type="button"
            onClick={() => {
              setGuide(!guide);
              onClose();
            }}
          >
            {guide ? 'End the guide' : 'Guide me step by step'}
          </button>
        </section>
        {HELP.map((h) => (
          <section key={h.title}>
            <h3>{h.title}</h3>
            <p>{h.body}</p>
          </section>
        ))}
      </div>
    </dialog>
  );
}
