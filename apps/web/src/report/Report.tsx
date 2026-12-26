import type { CutoffRows, Explanation } from '@tabular-studio/engine-client';
import { canonicalJson } from '@tabular-studio/schema';
import type { ReactNode } from 'react';
import { TYPE_LABEL } from '../components/ColumnTable';
import { explainGraphs } from '../components/ExplainGraphs';
import { SavePictures } from '../components/Graphs';
import { ConfusionMatrix } from '../components/finish/ConfusionMatrix';
import {
  AnswerPushes,
  CallsInWords,
  ImportanceBars,
  MeasuredOn,
  TypicalError,
  howWrong,
} from '../components/finish/Explained';
import { Scatter } from '../components/finish/Scatter';
import { TestLog, TestScores } from '../components/finish/TestResult';
import { cellText, count, day, percent, readable } from '../components/ui';
import { counter, cutoffRule, scoresAt, viewAt } from '../finish/cutoff';
import { modelName } from '../pipeline/models';
import { qualityOf } from '../pipeline/quality';
import { formatScore, metricInfo } from '../runs/metrics';
import {
  inputHash,
  rankRuns,
  scoresInUse,
  trainScore,
  validationScore,
  type ChosenCutoff,
  type RunRecord,
} from '../runs/records';
import {
  ABOUT_ONE_CLASS,
  checkOf,
  headline,
  scoredOn,
  targetOf,
  withoutRows,
  type ReportFacts,
} from './facts';

function Table({
  label,
  heads,
  children,
}: {
  label: string;
  heads: string[];
  children: ReactNode;
}) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={label}>
      <table className="data-table">
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A heading with what it introduces, on one page when it is printed. */
const Keep = ({ children }: { children: ReactNode }) => <div className="keep">{children}</div>;

function MainResult({ run, runs, openings, explanation }: ReportFacts) {
  const metric = run.primaryMetric;
  const { label, meaning } = metricInfo(metric);
  const { test } = run.metrics;
  const score = formatScore((test ?? scoresInUse(run))[metric]);
  const on = scoredOn(run);
  const plain = headline(run);
  const positive = ABOUT_ONE_CLASS.includes(metric) ? explanation.curves?.positive : undefined;
  return (
    <div className="result">
      {plain ? (
        <>
          <p className="headline">
            {plain.before} <strong>{plain.figure}</strong>
            {plain.before && ','} {plain.after}.
          </p>
          <p>Measured {plain.on}.</p>
        </>
      ) : (
        <p className="headline">
          <strong>{score}</strong> {label} {on}
        </p>
      )}
      <p className="muted">
        {plain && `Main score: ${label} ${score}${on === plain.on ? '' : `, ${on}`}. `}
        {meaning}
        {positive !== undefined && ` Here the class to find is “${positive}”.`}
      </p>
      {run.cutoff && <p className="muted">With a chosen cut-off: {cutoffRule(run.cutoff)}.</p>}
      {!test && (
        <p>
          <strong>The final test has not been run.</strong>
          {run.cutoff
            ? ' The cut-off was chosen on validation rows, so new data may score a little worse.'
            : rankRuns(runs, metric).length > 1 &&
              ' This score was used to choose between models, so new data may score a little worse.'}
          {openings.length > 0 &&
            ' The test rows were already opened for another model tried here.'}
        </p>
      )}
    </div>
  );
}

function TheData({ run, profile, engine, explanation }: ReportFacts) {
  const target = targetOf(run);
  const roles = Object.fromEntries(
    run.pipelineSnapshot.dataset.columns.map((c) => [c.name, c.role]),
  );
  const quality = qualityOf(profile, roles);
  const { rounds } = checkOf(run);
  const part = (name: string): string =>
    name === target ? 'predicted' : explanation.needs.includes(name) ? 'needed' : 'left out';
  return (
    <>
      <Keep>
        <h2>How it was made</h2>
        <h3>The data</h3>
        <p>
          The file <strong>{run.dataset.name}</strong>. The training rows are the ones the model
          learned from.
          {rounds > 0 &&
            ` To compare it with other models it was trained in ${rounds} rounds, each time on one part of these rows, and scored on the rest.`}
          {engine.rows.validation > 0 &&
            (rounds > 0
              ? ' The validation rows were kept apart to see where it goes wrong.'
              : ' The validation rows are for comparing models.')}
          {engine.rows.test > 0 && ' The test rows were kept apart for one last check.'}
        </p>
        <dl className="figures">
          {[
            ['Rows', quality.rows],
            ['Columns', quality.columns],
            ['Training rows', engine.rows.train],
            ['Validation rows', engine.rows.validation],
            ['Test rows', engine.rows.test],
          ].map(([name, n]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{count(n as number)}</dd>
            </div>
          ))}
        </dl>
      </Keep>
      <ul>
        {quality.notes.map((n) => (
          <li key={n.key}>{n.text}</li>
        ))}
      </ul>
      <Table
        label="Columns of the file"
        heads={['Column', 'Kind', 'In this model', 'Empty', 'Different values']}
      >
        {profile.columns.map((c) => (
          <tr key={c.name}>
            <td className="mono">{c.name}</td>
            <td>{TYPE_LABEL[c.dtype]}</td>
            <td>{part(c.name)}</td>
            <td>{percent(c.missingPct)}</td>
            <td>{count(c.unique)}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function ModelsTried({ run, runs }: ReportFacts) {
  const metric = run.primaryMetric;
  const { rounds } = checkOf(run);
  const { label } = metricInfo(metric);
  /** What makes the score of another run something else than this one's. */
  const differences = (r: RunRecord): string =>
    [
      inputHash(r.pipelineSnapshot, r.nodeHashes) !==
        inputHash(run.pipelineSnapshot, run.nodeHashes) && 'its data was prepared',
      canonicalJson(checkOf(r)) !== canonicalJson(checkOf(run)) && 'it was checked',
    ]
      .filter(Boolean)
      .join(' and ');
  const tried = rankRuns(runs, metric);
  return (
    <Keep>
      <h3>The models tried</h3>
      <p className="muted">
        {tried.length > 1
          ? 'Best first, by their score on rows they did not learn from'
          : 'One model was trained, and scored on rows it did not learn from'}
        {rounds > 0 ? `: the average of ${rounds} rounds for the chosen one.` : '.'}
        {runs.some((r) => r.cutoff) &&
          (tried.length > 1
            ? ' These scores are at each model’s own cut-off.'
            : ' These scores are at its own cut-off.')}
      </p>
      <Table
        label="The models tried"
        heads={['Model', `${label} on rows it did not learn from`, 'On rows it learned']}
      >
        {tried.map((r) => (
          <tr key={r.runId} className={r.runId === run.runId ? 'chosen' : ''}>
            <td>
              {r.label}
              {r.runId === run.runId && <span className="tag good">chosen</span>}
              {/* a run is called after its model until the user gives it a name */}
              {!r.label.startsWith(modelName(r.algorithm)) && (
                <p className="muted small">{modelName(r.algorithm)}</p>
              )}
              {differences(r) && (
                <p className="muted small">
                  Not a like-for-like comparison: {differences(r)} in another way.
                </p>
              )}
            </td>
            <td className="strong">{formatScore(validationScore(r, metric))}</td>
            <td>{formatScore(trainScore(r, metric))}</td>
          </tr>
        ))}
      </Table>
    </Keep>
  );
}

/** What the chosen cut-off changes, counted on the same rows as the model's own. */
function AtTheCutoff({ chosen, rows }: { chosen: ChosenCutoff; rows: CutoffRows }) {
  const own = scoresAt(counter(rows)(rows.own));
  return (
    <>
      <p>
        The model normally says “{rows.positive}” when its {rows.kind} is above {rows.own}. Here{' '}
        {chosen.value} was chosen instead. The right and wrong calls below are at the chosen
        cut-off.
      </p>
      <Table
        label="What the cut-off changes"
        heads={['Score', 'At its own cut-off', 'At the chosen one']}
      >
        {Object.entries(chosen.scores).map(([name, score]) => (
          <tr key={name}>
            <td>{metricInfo(name).label}</td>
            <td>{formatScore(own[name])}</td>
            <td className="strong">{formatScore(score)}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function HowWell({ run, explanation, withRows }: ReportFacts) {
  const shown = run.cutoff ? viewAt(explanation, run.cutoff.value) : explanation;
  const { confusion, residuals } = shown;
  const [first, ...rest] = [
    run.cutoff && explanation.cutoff && (
      <AtTheCutoff chosen={run.cutoff} rows={explanation.cutoff} />
    ),
    confusion && (
      <>
        <h3>Right and wrong calls</h3>
        <CallsInWords errorRate={shown.errorRate} />
        <ConfusionMatrix classes={confusion.classes} matrix={confusion.matrix} />
      </>
    ),
    residuals && (
      <>
        <h3>How far off it is</h3>
        <p>
          <TypicalError residuals={residuals} />
        </p>
        {withRows && (
          <>
            <p className="muted">
              Each dot is one row: its real value across, and the model’s answer up. On the line the
              two are the same.
            </p>
            <Scatter
              actual={residuals.actual}
              predicted={residuals.predicted}
              label="Predicted values against actual values"
            />
          </>
        )}
      </>
    ),
    ...explainGraphs(shown)
      .filter((g) => withRows || !g.showsRows)
      .map((g) => (
        <>
          <h3>{g.label}</h3>
          <p className="muted">{g.help}</p>
          {g.draw()}
        </>
      )),
    <MostWrong explanation={shown} ownCutoff={!!run.cutoff} />,
  ].filter(Boolean);
  return (
    <section>
      <Keep>
        <h2>How well it does</h2>
        <p>
          Measured on <MeasuredOn explanation={explanation} />
        </p>
        {first}
      </Keep>
      {rest.map((part, i) => (
        <Keep key={i}>{part}</Keep>
      ))}
    </section>
  );
}

function MostWrong({
  explanation: { task, worst },
  ownCutoff,
}: {
  explanation: Explanation;
  /** Whether to say that these are answers at the model's own cut-off, because another was chosen. */
  ownCutoff: boolean;
}) {
  const rows = worst.filter((w) => w.original);
  if (rows.length === 0) return null;
  const columns = Object.keys(rows[0]?.original ?? {});
  const off = task === 'classification' ? 'Sure' : 'Off by';
  return (
    <>
      <h3>The rows it got most wrong</h3>
      <p className="muted">
        As they are in the file, showing {columns.length} of its columns.
        {ownCutoff && ' These are its answers at its own cut-off, not at the chosen one.'}
      </p>
      <Table
        label="The rows it got most wrong"
        heads={['Line', 'Actual', 'Predicted', off, ...columns]}
      >
        {rows.map((w) => (
          <tr key={w.position}>
            <td>{w.fileRow}</td>
            <td>{readable(w.actual)}</td>
            <td>{readable(w.predicted)}</td>
            <td>{howWrong(w)}</td>
            {columns.map((c) => (
              <td key={c}>{cellText(w.original?.[c])}</td>
            ))}
          </tr>
        ))}
      </Table>
    </>
  );
}

function OneAnswer({ run, answer }: ReportFacts) {
  if (!answer) return null;
  const { row, found } = answer;
  return (
    <section>
      <Keep>
        <h2>One answer explained</h2>
        <p>
          The row it got most wrong is on line {row.fileRow} of the file, where {targetOf(run)} is
          really <strong>{readable(row.actual)}</strong>.
          {run.cutoff && ' The model’s answer here is at its own cut-off, not at the chosen one.'}
        </p>
        <div className="why">
          <AnswerPushes found={found} />
        </div>
      </Keep>
    </section>
  );
}

function FinalTest({ run, openings }: ReportFacts) {
  return (
    <section>
      <Keep>
        <h2>The final test</h2>
        {run.metrics.test ? (
          <>
            <p>
              The test rows were kept apart from the start, so this is the best guess of how the
              model does on new data.
              {run.testInterval &&
                ' The range below the table is a 95% range, found by drawing the test rows again many times.'}
            </p>
            <TestScores run={run} />
          </>
        ) : (
          <p>
            It has not been run for this model, so there is no score on rows that were kept apart.
          </p>
        )}
      </Keep>
      {openings.length > 0 && (
        <Keep>
          <h3>Each time the test rows were opened</h3>
          <TestLog openings={openings} />
        </Keep>
      )}
    </section>
  );
}

/** The report on one run: plain facts in, a page to read or print out. */
export function Report(given: ReportFacts) {
  const facts = given.withRows ? given : withoutRows(given);
  const { withRows, project, madeAt, run, engine, explanation } = facts;
  const needed = explanation.needs.length;
  return (
    <SavePictures value={false}>
      <main>
        <header>
          <h1>{project}</h1>
          <p>
            Predicts <strong>{targetOf(run)}</strong> with this model:{' '}
            <strong>{modelName(run.algorithm)}</strong>. It needs {needed}{' '}
            {needed === 1 ? 'column' : 'columns'} of the file.
          </p>
          <p className="muted">
            Report made on {day(madeAt)}. Model trained on {day(run.createdAt)}.
          </p>
          <MainResult {...facts} />
          <p className="privacy">
            {withRows
              ? 'This report includes values from rows of the file. Share it only with people who may see them.'
              : 'No value from any single row of the file is in this report, only names, counts, shares, averages and the size of its mistakes.'}
          </p>
        </header>
        <section>
          <Keep>
            <h2>What the model relies on</h2>
            <p className="muted">
              A longer bar means the model leans on that column more. The number is how much its{' '}
              {explanation.task === 'classification' ? 'accuracy' : 'R² score'} drops when the
              values of that column are mixed up between the rows.
            </p>
            <ImportanceBars explanation={explanation} />
          </Keep>
        </section>
        <HowWell {...facts} />
        <OneAnswer {...facts} />
        <FinalTest {...facts} />
        <section>
          <Keep>
            <h2>Limits</h2>
            <ul>
              {engine.limits.map((limit, i) => (
                <li key={i}>{limit}</li>
              ))}
            </ul>
          </Keep>
        </section>
        <section>
          <TheData {...facts} />
          <Keep>
            <h3>The steps</h3>
            <ol>
              {engine.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </Keep>
          <ModelsTried {...facts} />
          <footer className="muted small">
            Made with Tabular Studio. Seed {run.seed}. File fingerprint{' '}
            {run.dataset.fingerprint.slice(0, 16)}. Libraries:{' '}
            {Object.entries(engine.libraries)
              .map(([name, version]) => `${name} ${version}`)
              .join(', ')}
            .
          </footer>
        </section>
      </main>
    </SavePictures>
  );
}
