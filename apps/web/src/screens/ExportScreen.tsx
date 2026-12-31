import { modelName } from '../pipeline/models';
import type { ExportFile, PredictFileResult } from '@tabular-studio/engine-client';
import { useRef, useState } from 'react';
import { Notice } from '../components/ui';
import { useCandidate } from '../finish/candidate';
import { cutoffRule } from '../finish/cutoff';
import { saveFile, saveText } from '../finish/files';
import { runPayload } from '../finish/info';
import { ensureModel, useFinish } from '../finish/model';
import { testWasUsed } from '../finish/finalTest';
import { formatScore, metricInfo } from '../runs/metrics';
import { scoresInUse } from '../runs/records';
import { DATA_FILES } from '../state/actions';
import { getEngine } from '../state/engine';
import { useProject } from '../state/project';
import { useUi } from '../state/ui';

type Kind = 'bundle' | 'script' | 'notebook' | 'card' | 'report';

const CHOICES: { kind: Kind; title: string; text: string; button: string }[] = [
  {
    kind: 'report',
    title: 'Report',
    text: 'One file to share: the result, what the model relies on, the graphs, the final test, the limits and how it was made. It opens in any browser, and printing it from there makes a PDF.',
    button: 'Download the report',
  },
  {
    kind: 'bundle',
    title: 'Model bundle',
    text: 'A zip with the trained model, everything it needs to prepare new data, a predict command and the model card. Runs wherever Python with the listed libraries runs.',
    button: 'Download the bundle',
  },
  {
    kind: 'script',
    title: 'Python script',
    text: 'Plain Python code that redoes every step on your file and gives the same scores. No Tabular Studio needed to run it.',
    button: 'Download the script',
  },
  {
    kind: 'notebook',
    title: 'Notebook',
    text: 'The same code as a Jupyter notebook, one step per cell, each with a short note on what it does.',
    button: 'Download the notebook',
  },
  {
    kind: 'card',
    title: 'Model card',
    text: 'One page: what data the model learned from, how it was prepared, its scores, and where to be careful.',
    button: 'Download the card',
  },
];

function Predict({ runId }: { runId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<(PredictFileResult & { from: string }) | null>(null);
  const run = useCandidate();

  const choose = async (file: File | undefined): Promise<void> => {
    if (!file || !run) return;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      await ensureModel(run);
      const out = await getEngine().predictFile(
        runId,
        { name: file.name, bytes: await file.arrayBuffer() },
        run.cutoff?.value,
      );
      setResult({ ...out, from: file.name });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The predictions could not be made.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const columns = result
    ? [...Object.keys(result.preview[0] ?? {}).slice(0, 4), ...result.columns]
    : [];
  return (
    <section className="card stack" aria-label="Predict on a new file">
      <h2>Predict for new rows</h2>
      <p className="muted">
        Choose a CSV or Excel file with the same columns as your training file (the column to
        predict can be missing). The predictions are made on this computer; the file is not
        uploaded.
      </p>
      <div className="row">
        <input
          ref={input}
          type="file"
          accept={DATA_FILES}
          onChange={(e) => void choose(e.target.files?.[0])}
          disabled={busy}
          aria-label="New data file"
        />
        {busy && (
          <span className="muted" role="status">
            Working…
          </span>
        )}
      </div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {result && (
        <div className="stack" aria-live="polite">
          <p>
            Predicted <strong>{result.rows.toLocaleString('en-GB')}</strong> rows from {result.from}
            .
          </p>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="The first predictions">
            <table className="data-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c} className={result.columns.includes(c) ? 'strong' : ''}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.preview.slice(0, 10).map((row, i) => (
                  <tr key={i}>
                    {columns.map((c) => (
                      <td key={c}>
                        {String(
                          typeof row[c] === 'number'
                            ? Math.round((row[c] as number) * 1000) / 1000
                            : (row[c] ?? ''),
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => saveText('predictions.csv', result.csv, 'text/csv')}
            >
              Download all predictions
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function ExportScreen() {
  const run = useCandidate();
  const project = useProject();
  const mode = useUi((s) => s.mode);
  const preparing = useFinish((s) => s.preparing);
  const reproduction = useFinish((s) => (run ? s.reproduction[run.runId] : undefined));
  const [busy, setBusy] = useState<Kind | 'check' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<string[]>([]);
  const [withRows, setWithRows] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!run) return <Notice kind="info">Choose a run on the Compare screen first.</Notice>;
  const tested = testWasUsed(run);
  const info = metricInfo(run.primaryMetric);
  const payload = runPayload(run, project);

  const make = async (kind: Kind): Promise<void> => {
    setBusy(kind);
    setProblem(null);
    try {
      let files: ExportFile[];
      if (kind === 'bundle') {
        await ensureModel(run);
        files = await getEngine().exportBundle(run.runId, payload);
      } else if (kind === 'report') {
        // Loaded only now: turning the page into text needs a large part of React nothing else uses
        const { makeReport } = await import('../report/make');
        files = [await makeReport(run, withRows)];
      } else {
        files = await getEngine().exportText(JSON.stringify(run.pipelineSnapshot), payload, [kind]);
      }
      for (const f of files) saveFile(f);
      setMade((m) => [...new Set([...m, kind])]);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The file could not be made.');
    } finally {
      setBusy(null);
    }
  };

  const check = async (): Promise<void> => {
    setBusy('check');
    setProblem(null);
    try {
      await ensureModel(run, true);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The check could not be run.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <section className="card stack" aria-label="The model to export">
        <h2>{run.label}</h2>
        <p>
          {modelName(run.algorithm)}, {info.label}{' '}
          {formatScore(scoresInUse(run)[run.primaryMetric])} on validation rows
          {tested && run.metrics.test
            ? `, ${formatScore(run.metrics.test[run.primaryMetric])} on the test rows.`
            : '.'}
        </p>
        {run.cutoff && (
          <p className="muted">
            Your cut-off goes with it: {cutoffRule(run.cutoff)}. The files and the predictions below
            use it.
          </p>
        )}
        {!tested && (
          <Notice kind="warn">
            The final test has not been run. You can still export, and the model card and the report
            will say the test is missing.
          </Notice>
        )}
        {preparing === run.runId && (
          <p className="muted" role="status">
            Training the model again from its saved settings (only the newest few stay in memory)…
          </p>
        )}
      </section>

      {problem && <Notice kind="error">{problem}</Notice>}

      <div className="export-grid">
        {CHOICES.map((c) => (
          <section
            className={c.kind === 'report' ? 'card wide' : 'card'}
            key={c.kind}
            aria-label={c.title}
          >
            <h3>{c.title}</h3>
            <p className="muted small">{c.text}</p>
            {c.kind === 'report' && (
              <div>
                <label className="tick">
                  <input
                    type="checkbox"
                    checked={withRows}
                    disabled={busy === 'report'}
                    aria-describedby="report-rows"
                    onChange={(e) => {
                      setWithRows(e.target.checked);
                      setMade((m) => m.filter((k) => k !== 'report')); // the next one is another file
                    }}
                  />
                  <span>Include values from my rows</span>
                </label>
                <p className="muted small" id="report-rows">
                  Ticked, it also shows the rows it got most wrong, one answer explained, and graphs
                  that draw single rows as dots. Not ticked, no value from any single row is in it.
                </p>
              </div>
            )}
            <div className="row">
              <button
                type="button"
                className={made.includes(c.kind) ? '' : 'primary'}
                disabled={busy !== null}
                onClick={() => void make(c.kind)}
              >
                {busy === c.kind ? 'Working…' : made.includes(c.kind) ? 'Download again' : c.button}
              </button>
            </div>
          </section>
        ))}
      </div>

      <Predict runId={run.runId} />

      {mode === 'expert' && (
        <section className="card stack" aria-label="Expert tools">
          <h2>Expert tools</h2>
          <div className="row wrap">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(JSON.stringify(run.pipelineSnapshot, null, 2))
                  .then(() => setCopied(true));
              }}
            >
              {copied ? 'Copied' : 'Copy the pipeline JSON'}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => void check()}>
              {busy === 'check' ? 'Training again…' : 'Check that it reproduces'}
            </button>
          </div>
          <p className="muted small">
            The pipeline JSON is the exact list of steps, with the seed, that made this run. The
            reproduce check trains the model again from it and compares the validation scores with
            the saved ones.
          </p>
          {reproduction && (
            <Notice kind={reproduction.identical ? 'info' : 'warn'}>
              {reproduction.identical
                ? 'Trained again from the saved settings, the validation scores came out identical.'
                : `Trained again, the validation scores differ from the saved ones by up to ${(reproduction.worst * 100).toFixed(3)}%. Something changed since the run (the file, the engine version or a library).`}
            </Notice>
          )}
        </section>
      )}
    </div>
  );
}
