import { useEffect, useRef, useState } from 'react';
import markUrl from '../assets/tabular-studio-mark.svg';
import { LoadingCard } from '../components/Loading';
import { PhoneNotice } from '../components/PhoneNotice';
import { Notice } from '../components/ui';
import { useEngine } from '../state/engine';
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
}

export interface StartupProps {
  samples: SampleInfo[];
  saved: SavedProject | null;
  message: string | null;
  onNew: () => void;
  onSample: (sample: SampleInfo) => void;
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
  return (
    <div className="startup">
      <main className="startup-inner">
        <header className="startup-brand">
          <img src={markUrl} alt="" width={40} height={40} />
          <h1 className="wordmark big">Tabular Studio</h1>
        </header>
        <p className="lead">
          Train and check machine learning models from a CSV file, step by step. Everything runs on
          this computer.
        </p>
        <PhoneNotice />
        {support.blocking ? (
          <Notice kind="error">{support.blocking}</Notice>
        ) : (
          <LoadingCard progress={progress} error={error} onRetry={() => void start()} />
        )}
        {support.warnings.map((w) => (
          <Notice key={w} kind="warn">
            {w}
          </Notice>
        ))}
        {message && <Notice kind="error">{message}</Notice>}
        <section className="startup-actions">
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
          <h2>Start</h2>
          <div className="row">
            <button
              type="button"
              className={saved ? '' : 'primary'}
              disabled={!ready}
              onClick={onNew}
            >
              New project
            </button>
            <button type="button" onClick={() => input.current?.click()}>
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
          <h2 className="mt">Or try a sample dataset</h2>
          <p className="muted small">
            New here? Pick Home prices. It takes you from a file to a tested model in a few minutes,
            and the Help button explains each idea as you meet it.
          </p>
          <div className="sample-grid">
            {samples.map((s) => (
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
          {!ready && !error && (
            <p className="muted small">The buttons turn on when the engine is ready.</p>
          )}
        </section>
        <section className="startup-about" aria-labelledby="about-tabular-studio">
          <h2 id="about-tabular-studio">What you can do with Tabular Studio</h2>
          <p>
            Tabular Studio is a free, no-code tool for machine learning on tables. Add a CSV file,
            say what you want to predict (a number or a category), clean and prepare the columns,
            train and compare more than fifteen models, look at what the best one relies on, test it
            once on rows it has never seen, and take the trained model and the Python code away.
          </p>
          <ul>
            <li>
              <strong>Private.</strong> Python runs inside this page, in your browser. Your file is
              never uploaded, and the page is not allowed to send it anywhere.
            </li>
            <li>
              <strong>Honest scores.</strong> Anything that learns from the data learns from the
              training rows only. The test rows stay sealed until the end, and every opening is
              logged.
            </li>
            <li>
              <strong>Readable advice.</strong> Suggestions come from explicit rules that show the
              numbers behind them. You can preview, apply, undo or dismiss each one.
            </li>
            <li>
              <strong>Yours to keep.</strong> Export the model, a plain pandas and scikit-learn
              script, a notebook and a model card.
            </li>
          </ul>
          <p className="muted small">
            It works best in a recent Chrome or Edge on a computer. The source code is open:{' '}
            <a href="https://github.com/lovishmanchanda/tabular-studio" rel="noopener">
              github.com/lovishmanchanda/tabular-studio
            </a>
            .
          </p>
        </section>
      </main>
    </div>
  );
}
