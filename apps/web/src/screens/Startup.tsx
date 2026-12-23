import { useEffect, useRef, useState } from 'react';
import { LoadingCard } from '../components/Loading';
import { Mark } from '../components/Mark';
import { PhoneNotice } from '../components/PhoneNotice';
import { Notice } from '../components/ui';
import { useEngine } from '../state/engine';
import type { ScreenId } from '../screens';
import { currentSupport } from '../state/support';
import type { SavedProject } from '../state/persist';

export interface SampleInfo {
  id: string;
  file: string;
  name: string;
  description: string;
  goal: 'number' | 'category' | 'groups';
  target?: string;
  exclude?: string[];
  reference?: string;
  /** The screen it opens on: the target, unless there is something to see before that. */
  opensOn?: ScreenId;
  /** The sample the guide is shown with. */
  guided?: boolean;
}

export interface StartupProps {
  samples: SampleInfo[];
  saved: SavedProject | null;
  message: string | null;
  onNew: () => void;
  onSample: (sample: SampleInfo, guide?: boolean) => void;
  onContinue: () => void;
  onDiscard: () => void;
  onOpenFile: (file: File) => void;
}

export function Startup({
  samples,
  saved,
  message,
  onNew,
  onSample,
  onContinue,
  onDiscard,
  onOpenFile,
}: StartupProps) {
  const { phase, progress, error, start } = useEngine();
  const input = useRef<HTMLInputElement>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const support = currentSupport();
  useEffect(() => {
    if (!support.blocking) void start();
  }, [start, support.blocking]);

  const ready = phase === 'ready';
  // Grouping rows is not built yet, so its sample would lead to a screen that cannot go on.
  const usable = samples.filter((s) => s.goal !== 'groups');
  const guided = usable.find((s) => s.guided);
  return (
    <div className="startup">
      <header className="landing-bar">
        <div className="brand">
          <Mark size={24} />
          <span className="wordmark">Tabular Studio</span>
        </div>
        <nav aria-label="About">
          <a href="#how">How it works</a>
          <a href="https://github.com/lovishmanchanda/tabular-studio" rel="noopener">
            Source code
          </a>
        </nav>
      </header>
      <main className="startup-inner">
        <PhoneNotice />
        {support.blocking && <Notice kind="error">{support.blocking}</Notice>}
        {support.warnings.map((w) => (
          <Notice key={w} kind="warn">
            {w}
          </Notice>
        ))}
        {message && <Notice kind="error">{message}</Notice>}

        <section className="hero">
          <div className="hero-copy">
            <p className="overline">Free and open source. Runs in your browser.</p>
            <h1>Build and test models from a spreadsheet, without code.</h1>
            <p className="lead">
              Load a CSV or Excel file, prepare it, compare nineteen models and get one honest score
              on rows that were kept aside. Your file never leaves this computer.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className={saved ? 'large' : 'primary large'}
                disabled={!ready || !guided}
                onClick={() => guided && onSample(guided, true)}
              >
                Show me how
              </button>
              <button type="button" className="large" disabled={!ready} onClick={onNew}>
                New project
              </button>
              <button type="button" className="quiet" onClick={() => input.current?.click()}>
                Open a project file
              </button>
              <input
                ref={input}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onOpenFile(f);
                  e.target.value = '';
                }}
              />
            </div>
            {!support.blocking &&
              (ready ? (
                <p className="overline" role="status">
                  The Python engine is ready.
                </p>
              ) : (
                <LoadingCard progress={progress} error={error} onRetry={() => void start()} />
              ))}
            {saved && (
              <div className="card continue">
                <div>
                  <strong>{saved.project.name}</strong>
                  <span className="muted block small">
                    Saved on this device{' '}
                    {new Date(saved.savedAt).toLocaleString('en-GB', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
                <div className="row">
                  <button type="button" className="primary" disabled={!ready} onClick={onContinue}>
                    Continue
                  </button>
                  {confirmDiscard ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDiscard(false);
                        onDiscard();
                      }}
                    >
                      Yes, discard it
                    </button>
                  ) : (
                    <button type="button" onClick={() => setConfirmDiscard(true)}>
                      Discard
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <Preview />
        </section>

        <section className="band" id="how" aria-labelledby="about-tabular-studio">
          <h2 id="about-tabular-studio">What you can do with Tabular Studio</h2>
          <ol className="steps-row">
            {STEPS.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="band" aria-labelledby="samples-heading">
          <h2 id="samples-heading">Start with sample data</h2>
          <p className="muted">
            A few minutes from a file to a tested model. “Show me how” opens the first one with a
            guide that points at each step.
          </p>
          <div className="sample-grid">
            {usable.map((s) => (
              <button
                type="button"
                key={s.id}
                className="sample"
                disabled={!ready}
                onClick={() => onSample(s)}
              >
                <strong>{s.name}</strong>
                <span className="muted">{s.description}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="band" aria-labelledby="trust-heading">
          <h2 id="trust-heading">Built so the score means something</h2>
          <div className="columns">
            {PRINCIPLES.map(([title, text]) => (
              <div key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>

        <footer className="landing-foot">
          <span>MIT licence. Works best in a recent Chrome or Edge on a computer.</span>
          <a href="https://github.com/lovishmanchanda/tabular-studio" rel="noopener">
            github.com/lovishmanchanda/tabular-studio
          </a>
        </footer>
      </main>
    </div>
  );
}

const STEPS: [string, string][] = [
  [
    'Load',
    'Add a CSV or Excel file and say what to predict, a number or a category. Columns are described for you.',
  ],
  [
    'Prepare',
    'Fill gaps, handle extreme values and turn text into numbers, with advice that shows its numbers.',
  ],
  [
    'Train and compare',
    'Watch models learn, tune them, and see what the best one relies on and where it fails.',
  ],
  [
    'Test and export',
    'Score it once on sealed rows, then take the model, a Python script, a notebook and a model card.',
  ],
];

const PRINCIPLES: [string, string][] = [
  [
    'Private',
    'Python runs inside this page. Your file is never uploaded, and the page is not allowed to send it anywhere.',
  ],
  [
    'Honest',
    'Anything that learns from the data learns from the training rows only. Every opening of the test rows is logged.',
  ],
  [
    'Readable',
    'Suggestions come from written rules, not guesswork. You can preview, apply, undo or dismiss each one.',
  ],
];

/** A few real rows of the Home prices sample, with the three parts the rows are divided into. */
function Preview() {
  const rows = [
    ['99.9', '4', '5', 'Bath', '224.3'],
    ['92.8', '4', '58', 'York', '165.8'],
    ['114.9', '5', '68', 'York', '202.5'],
    ['70.7', '4', '64', 'Leeds', '109.3'],
    ['88.6', '3', '22', 'Leeds', '174.1'],
    ['108.3', '5', '67', 'York', '208.8'],
  ];
  return (
    <figure className="preview">
      <figcaption>
        <strong>housing.csv</strong>
        <span>600 rows · predicting price</span>
      </figcaption>
      <table>
        <thead>
          <tr>
            {['area', 'rooms', 'age', 'city', 'price'].map((c) => (
              <th key={c} scope="col" className={c === 'price' ? 'target' : undefined}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.join()}>
              {r.map((v, i) => (
                <td key={i} className={i === 4 ? 'target' : undefined}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="preview-split" aria-hidden="true">
        <span className="train" />
        <span className="validation" />
        <span className="test" />
      </div>
      <p className="preview-legend">
        <span className="train">Train 70%</span>
        <span className="validation">Validation 15%</span>
        <span className="test">Test 15%, sealed</span>
      </p>
    </figure>
  );
}
