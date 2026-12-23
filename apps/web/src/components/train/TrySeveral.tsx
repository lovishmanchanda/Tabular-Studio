import { SCALE_COLUMNS, needsScaling } from '@tabular-studio/rules';
import { useMemo, useState } from 'react';
import { FIRST_TRIES, modelFor, modelsFor, type ModelInfo } from '../../pipeline/models';
import { names } from '../../screens/shared';
import { useProject } from '../../state/project';
import { applyPatchAs } from '../../state/suggestions';
import { useUi } from '../../state/ui';
import { duration, guardFor, type Guard } from '../../training/guard';
import { trainSeveral, useSeveral } from '../../training/several';
import { useTraining } from '../../training/store';
import { Notice } from '../ui';

interface Option {
  info: ModelInfo;
  guard: Guard;
  /** It leans on the columns with the biggest numbers, and nothing scales them yet. */
  unscaled: boolean;
}

/** Below this many seconds a model's own time is not worth a line. */
const WORTH_SAYING = 5;
/** What each model takes on top of learning: getting its library ready, scoring and saving. */
const OVERHEAD_SECONDS = 1;

/** Picks several models and trains them one after another, to see which kind suits the data. */
export function TrySeveral() {
  const project = useProject();
  const { goTo, markDone } = useUi();
  const busy = useTraining((t) => t.running) || useSeveral((s) => s.running);
  const [ticked, setTicked] = useState(FIRST_TRIES);
  const options = useMemo(
    () =>
      modelsFor(project.goal).map((info): Option => {
        const model = modelFor(project, info.id);
        return {
          info,
          guard: guardFor({ ...project, model }),
          unscaled:
            !project.prepare.some((s) => s.type === 'scale') &&
            needsScaling(info.id, (n) => model.params[n]?.value, project.goal === 'category'),
        };
      }),
    [project],
  );
  const chosen = options.filter((o) => ticked.includes(o.info.id) && !o.guard.blocking);
  const seconds = chosen.reduce((sum, o) => sum + o.guard.seconds + OVERHEAD_SECONDS, 0);
  const unscaled = chosen.filter((o) => o.unscaled).map((o) => o.info);

  const start = (): void => {
    void trainSeveral(chosen.map((o) => o.info.id));
    markDone('model');
    goTo('train');
  };
  const tick = ({ info, guard }: Option) => {
    const slow = guard.seconds >= WORTH_SAYING ? `About ${duration(guard.seconds)}` : null;
    const detail = guard.blocking ?? slow;
    return (
      <label key={info.id} className="tick">
        <input
          type="checkbox"
          checked={ticked.includes(info.id) && !guard.blocking}
          disabled={guard.blocking !== null}
          onChange={(e) =>
            setTicked(
              e.target.checked ? [...ticked, info.id] : ticked.filter((id) => id !== info.id),
            )
          }
        />
        <span>
          {info.name}
          {detail && <span className="muted small block">{detail}</span>}
        </span>
      </label>
    );
  };

  return (
    <section className="card stack" aria-label="Try several models">
      <h2>Not sure which one? Try several</h2>
      <p className="muted">
        They train one after another on the same rows, with balanced settings, and are ranked by
        their score on validation rows.
      </p>
      <div className="ticks">
        {options.filter((o) => FIRST_TRIES.includes(o.info.id)).map(tick)}
      </div>
      <details className="more">
        <summary>More models</summary>
        <div className="ticks">
          {options.filter((o) => !FIRST_TRIES.includes(o.info.id)).map(tick)}
        </div>
      </details>
      {unscaled.length > 0 && (
        <Notice kind="warn">
          The columns are not on one scale yet, so the ones with the biggest numbers would count too
          much. This makes the score unfairly low for: {names(unscaled)}.{' '}
          <button
            type="button"
            onClick={() => void applyPatchAs(SCALE_COLUMNS.label, SCALE_COLUMNS.patch)}
          >
            {SCALE_COLUMNS.label}
          </button>
        </Notice>
      )}
      <div className="row wrap">
        <button
          type="button"
          className="primary"
          disabled={busy || chosen.length === 0}
          onClick={start}
        >
          Train {chosen.length} {chosen.length === 1 ? 'model' : 'models'}
        </button>
        <span className="muted">
          {busy ? 'A model is training now.' : `About ${duration(seconds)} in the browser.`}
        </span>
      </div>
    </section>
  );
}
