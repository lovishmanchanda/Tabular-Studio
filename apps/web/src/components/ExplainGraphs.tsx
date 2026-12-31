import type { Explanation, ScatterData } from '@tabular-studio/engine-client';
import { type ReactNode, useState } from 'react';
import { BigHistogram, CurvePlot, LabelledBars, ScatterPlot } from './Graphs';

/** One way to look at a trained model. */
export interface ExplainGraph {
  id: 'mistakes' | 'spread' | 'roc' | 'pr' | 'classes';
  label: string;
  help: string;
  /** Whether it shows single rows, and not only counts, shares and averages. */
  showsRows: boolean;
  draw: () => ReactNode;
}

/** The graphs an explanation has the numbers for. */
export function explainGraphs(explanation: Explanation): ExplainGraph[] {
  const { residuals, errorHistogram, curves, confusion, rows } = explanation;
  const graphs: ExplainGraph[] = [];
  if (residuals)
    graphs.push({
      id: 'mistakes',
      label: 'Mistakes against the predicted value',
      help: 'Dots on the middle line are exact. A slope or a fan shape means the model errs in a pattern.',
      showsRows: true,
      draw: () => {
        const { actual, predicted } = residuals;
        const data: ScatterData = {
          kind: 'scatter',
          x: 'predicted',
          y: 'mistake (predicted − actual)',
          groups: [],
          points: predicted.map((p, i) => [p, p - (actual[i] as number), 0]),
          rows,
          used: rows,
          shown: predicted.length,
          correlation: null,
        };
        return <ScatterPlot data={data} />;
      },
    });
  if (errorHistogram)
    graphs.push({
      id: 'spread',
      label: 'How big the mistakes are',
      help: 'Mistakes are the prediction minus the real answer. A tall bar at zero is good.',
      showsRows: false,
      draw: () => {
        const { edges, counts } = errorHistogram;
        return (
          <BigHistogram
            counts={counts}
            min={edges[0] as number}
            max={edges[edges.length - 1] as number}
            mean={residuals?.meanError}
            label="How far off the predictions were"
            xLabel="mistake (predicted − actual)"
          />
        );
      },
    });
  if (curves)
    graphs.push(
      {
        id: 'roc',
        label: 'Catching the real ones, and false alarms (ROC)',
        help: 'The higher the curve bows above the dashed line, the better the model separates the two classes.',
        showsRows: false,
        draw: () => {
          const { fpr, tpr, auc } = curves.roc;
          return (
            <CurvePlot
              label="ROC curve"
              xLabel="false alarms (share of the other class called positive)"
              yLabel="real ones found"
              points={fpr.map((x, i) => [x, tpr[i] as number])}
              reference={{ from: [0, 0], to: [1, 1], name: 'A coin toss' }}
              caption={
                <span className="muted small">
                  Area under the curve: <strong>{auc.toFixed(3)}</strong> (0.5 is a coin toss, 1 is
                  perfect). “{curves.positive}” counts as the positive class.
                </span>
              }
            />
          );
        },
      },
      {
        id: 'pr',
        label: 'Precision against recall',
        help: 'Precision is how often a call of the positive class is right. Recall is how many of the real ones were found.',
        showsRows: false,
        draw: () => {
          const { recall, precision, average } = curves.pr;
          return (
            <CurvePlot
              label="Precision against recall"
              xLabel="recall (real ones found)"
              yLabel="precision (calls that were right)"
              points={recall.map((x, i) => [x, precision[i] as number])}
              reference={{
                from: [0, curves.share],
                to: [1, curves.share],
                name: 'Calling everything positive',
              }}
              caption={
                <span className="muted small">
                  Average precision: <strong>{average.toFixed(3)}</strong>. Useful when one class is
                  much rarer than the other.
                </span>
              }
            />
          );
        },
      },
    );
  if (confusion)
    graphs.push({
      id: 'classes',
      label: 'Scores for each class',
      help: 'A class with a short bar is one the model finds hard.',
      showsRows: false,
      draw: () => (
        <LabelledBars
          label="Precision and recall of each class"
          items={confusion.perClass.flatMap((c) => [
            { name: `recall · ${c.class}`, value: c.recall },
            { name: `precision · ${c.class}`, value: c.precision },
          ])}
          max={1}
          format={(v) => v.toFixed(2)}
        />
      ),
    });
  return graphs;
}

/** More ways to look at a trained model, drawn from rows it did not learn from. */
export function ExplainGraphs({ explanation }: { explanation: Explanation }) {
  const graphs = explainGraphs(explanation);
  const [id, setId] = useState<string | null>(null);
  const active = graphs.find((g) => g.id === id) ?? graphs[0];
  if (!active) return null;

  return (
    <section className="card stack" aria-label="More graphs">
      <div className="row-between">
        <h2>More graphs</h2>
        <label className="field inline">
          <span>Show</span>
          <select value={active.id} onChange={(e) => setId(e.target.value)}>
            {graphs.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted small">{active.help}</p>
      {active.draw()}
    </section>
  );
}
