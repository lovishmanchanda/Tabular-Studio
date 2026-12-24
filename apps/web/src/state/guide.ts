import { tidyFixes } from '../pipeline/tidy';
import { FIRST_TRIES, lacksScaling, modelsFor } from '../pipeline/models';
import type { RunRecord } from '../runs/records';
import { useRuns } from '../runs/store';
import type { ScreenId } from '../screens';
import { useTrainingBusy } from '../training/several';
import { blockedReason } from './gates';
import { useProject, type ProjectState } from './project';
import { useSuggestions } from './suggestions';
import { useUi } from './ui';

/**
 * The guide for a first project: one short explanation for each screen, and the one thing to do
 * there now. What is left to do is read from the project itself, so the guide works on any data
 * and can be switched on at any point.
 */

/** The controls the guide can point at. Each carries `data-guide-for`, and app.css outlines it. */
export const MARKS = [
  'next',
  'file',
  'suggestion',
  'tidy',
  'fills',
  'encode',
  'scale',
  'several',
  'train',
  'choose',
  'test',
] as const;
export type Mark = (typeof MARKS)[number];

export interface GuideState {
  project: ProjectState;
  runs: readonly RunRecord[];
  /** A model is training now. */
  busy: boolean;
  /** Something about the way the file was read is probably wrong, and there is a suggestion to fix it. */
  misread: boolean;
}

export interface Action {
  text: string;
  mark?: Mark;
  /** Whether this still has to be done. */
  open: (state: GuideState) => boolean;
}

export interface Tip {
  about: string;
  /** Things to do before moving on, in order. */
  actions?: Action[];
}

/** True while the screen's own rule for moving on is not met. */
const gate =
  (screen: ScreenId) =>
  ({ project, runs }: GuideState): boolean =>
    blockedReason(screen, project, runs) !== undefined;

const untrained = gate('train');

export const TIPS: Record<ScreenId, Tip> = {
  project: {
    about:
      'Every project starts with a question. Predicting a number, such as a price, works differently from predicting a category, such as yes or no.',
    actions: [{ text: 'Choose what you want to find out.', open: gate('project') }],
  },
  data: {
    about:
      'Each row is one example, and each column is one fact about it. The table shows what was found in every column.',
    actions: [
      { text: 'Add a file, or pick a sample.', mark: 'file', open: gate('data') },
      {
        text: 'Read the suggestion, then apply it. It fixes how the file is read.',
        mark: 'suggestion',
        open: ({ misread }) => misread,
      },
    ],
  },
  target: {
    about:
      'The model learns to predict one column from the others. An id number says nothing about new rows, so it is left out.',
    actions: [{ text: 'Set one column to “Predict this”.', open: gate('target') }],
  },
  tidy: {
    about:
      'Repeated rows and columns that never change only get in the way. Fixing them now is safe, because nothing has been learned from the data yet.',
    actions: [
      {
        text: 'Press “Apply all suggested”.',
        mark: 'tidy',
        open: ({ project }) => tidyFixes(project).some((fix) => !fix.on),
      },
    ],
  },
  split: {
    about:
      'Some rows are hidden from the model so that it can be checked fairly. Validation rows help you choose a model. Test rows are for one last check.',
  },
  explore: {
    about:
      'Look for columns that move with the answer. Only the training rows are drawn, so nothing here gives the test away.',
  },
  missing: {
    about:
      'Most models cannot work with empty cells. The values that fill them are worked out from the training rows only.',
    actions: [{ text: 'Press “Use the suggested fills”.', mark: 'fills', open: gate('missing') }],
  },
  features: {
    about: 'A model can only use numbers, so each word in a column becomes a yes-or-no column.',
    actions: [
      { text: 'Press “Use the suggested choices”.', mark: 'encode', open: gate('features') },
    ],
  },
  model: {
    about:
      'Nobody can say in advance which kind of model will suit a table, so it is normal to try a few. The constant guess shows the score that takes no skill.',
    actions: [
      {
        text: 'Press “Put the number columns on the same scale”, so that no column counts more just for having bigger numbers.',
        mark: 'scale',
        open: (s) =>
          untrained(s) &&
          modelsFor(s.project.goal).some(
            (m) => FIRST_TRIES.includes(m.id) && lacksScaling(s.project, m.id),
          ),
      },
      { text: 'Train the ticked models.', mark: 'several', open: untrained },
    ],
  },
  train: {
    about:
      'Each model learns from the training rows. Then it is scored on validation rows, which it has not seen.',
    actions: [
      { text: 'Wait until every model is done.', open: ({ busy }) => busy },
      { text: 'Press “Start training”.', mark: 'train', open: untrained },
    ],
  },
  compare: {
    about:
      'The best model is at the top. If a simple one scores almost as well, it is often the better choice.',
    actions: [
      {
        text: 'Press “Choose” beside the model you want to keep.',
        mark: 'choose',
        open: gate('compare'),
      },
    ],
  },
  explain: {
    about:
      'The longest bar is the column the model relies on most. Ask yourself whether that makes sense. With two classes, you can also move the cut-off to trade missed rows for false alarms.',
  },
  test: {
    about:
      'The test rows have been hidden until now, so this score is the honest one. That only works once.',
    actions: [{ text: 'Press “Run the final test”.', mark: 'test', open: gate('test') }],
  },
  export: {
    about:
      'You have a tested model. Take it with you as a bundle that is ready to use, as Python code, or as a one-page card.',
    actions: [
      {
        text: 'Download what you need. That was the whole path, and your own file works the same way.',
        open: () => true,
      },
    ],
  },
};

const NEXT: Action = { text: 'Press Next.', mark: 'next', open: () => true };

/** The one thing to do now on this screen. */
export const nextAction = (screen: ScreenId, state: GuideState): Action =>
  TIPS[screen].actions?.find((action) => action.open(state)) ?? NEXT;

/** What the guide says on the screen that is open, or null while it is off. */
export function useGuide(): (Pick<Tip, 'about'> & Pick<Action, 'text' | 'mark'>) | null {
  const { guide, screen } = useUi();
  const project = useProject();
  const runs = useRuns((s) => s.runs);
  const busy = useTrainingBusy();
  const misread = useSuggestions().some(
    (s) =>
      s.stage === 'data' && s.severity === 'warn' && !project.dismissed.includes(s.fingerprint),
  );
  if (!guide) return null;
  const { text, mark } = nextAction(screen, { project, runs, busy, misread });
  return { about: TIPS[screen].about, text, ...(mark ? { mark } : {}) };
}
