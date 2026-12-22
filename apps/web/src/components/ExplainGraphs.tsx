import type { Explanation, ScatterData } from '@tabular-studio/engine-client';
import { useState } from 'react';
import { BigHistogram, CurvePlot, LabelledBars, ScatterPlot } from './Graphs';

type Kind = 'mistakes' | 'spread' | 'roc' | 'pr' | 'classes';

/** More ways to look at a trained model, drawn from rows it did not learn from. */
export function ExplainGraphs({ explanation }: { explanation: Explanation }) {
  const options: { id: Kind; label: string; help: string }[] = [];
  if (explanation.residuals) {
    options.push(
      {
        id: 'mistakes',
        label: 'Mistakes against the predicted value',
        help: 'Dots on the middle line are exact. A slope or a fan shape means the model errs in a pattern.',
      },
      {
        id: 'spread',
        label: 'How big the mistakes are',
        help: 'Mistakes are the prediction minus the real answer. A tall bar at zero is good.',
      },
    );
  }
  if (explanation.curves) {
    options.push(
      {
        id: 'roc',
        label: 'Catching the real ones, and false alarms (ROC)',
        help: 'The higher the curve bows above the dashed line, the better the model separates the two classes.',
      },
      {
        id: 'pr',
        label: 'Precision against recall',
        help: 'Precision is how often a call of the positive class is right. Recall is how many of the real ones were found.',
      },
    );
  }
  if (explanation.confusion) {
    options.push({
      id: 'classes',
      label: 'Scores for each class',
      help: 'A class with a short bar is one the model finds hard.',
    });
  }
  const [kind, setKind] = useState<Kind | null>(null);
  if (options.length === 0) return null;
  const active = options.find((o) => o.id === kind) ?? (options[0] as (typeof options)[number]);

  let body: React.ReactNode = null;
  if (active.id === 'mistakes' && explanation.residuals) {
    const { actual, predicted } = explanation.residuals;
    const data: ScatterData = {
      kind: 'scatter',
      x: 'predicted',
      y: 'mistake (predicted − actual)',
      groups: [],
      points: predicted.map((p, i) => [p, p - (actual[i] as number), 0]),
      rows: explanation.rows,
      used: explanation.rows,
      shown: predicted.length,
      correlation: null,
    };
    body = <ScatterPlot data={data} />;
  } else if (active.id === 'spread' && explanation.errorHistogram) {
    const { edges, counts } = explanation.errorHistogram;
    body = (
      <BigHistogram
        counts={counts}
        min={edges[0] as number}
        max={edges[edges.length - 1] as number}
        mean={explanation.residuals?.meanError}
        label="How far off the predictions were"
      />
    );
  } else if (active.id === 'roc' && explanation.curves) {
    const { fpr, tpr, auc } = explanation.curves.roc;
    body = (
      <CurvePlot
        label="ROC curve"
        xLabel="false alarms (share of the other class called positive)"
        yLabel="real ones found"
        points={fpr.map((x, i) => [x, tpr[i] as number])}
        reference={{ from: [0, 0], to: [1, 1], name: 'A coin toss' }}
        caption={
          <span className="muted small">
            Area under the curve: <strong>{auc.toFixed(3)}</strong> (0.5 is a coin toss, 1 is
            perfect). “{explanation.curves.positive}” counts as the positive class.
          </span>
        }
      />
    );
  } else if (active.id === 'pr' && explanation.curves) {
    const { recall, precision, average } = explanation.curves.pr;
    const share = explanation.curves.share;
    body = (
      <CurvePlot
        label="Precision against recall"
        xLabel="recall (real ones found)"
        yLabel="precision (calls that were right)"
        points={recall.map((x, i) => [x, precision[i] as number])}
        reference={{ from: [0, share], to: [1, share], name: 'Calling everything positive' }}
        caption={
          <span className="muted small">
            Average precision: <strong>{average.toFixed(3)}</strong>. Useful when one class is much
            rarer than the other.
          </span>
        }
      />
    );
  } else if (active.id === 'classes' && explanation.confusion) {
    const items = explanation.confusion.perClass.flatMap((c) => [
      { name: `${c.class} · recall`, value: c.recall },
      { name: `${c.class} · precision`, value: c.precision },
    ]);
    body = (
      <LabelledBars
        label="Precision and recall of each class"
        items={items}
        max={1}
        format={(v) => v.toFixed(2)}
      />
    );
  }

  return (
    <section className="card stack" aria-label="More graphs">
      <div className="row-between">
        <h2>More graphs</h2>
        <label className="field inline">
          <span>Show</span>
          <select value={active.id} onChange={(e) => setKind(e.target.value as Kind)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted small">{active.help}</p>
      {body}
    </section>
  );
}
