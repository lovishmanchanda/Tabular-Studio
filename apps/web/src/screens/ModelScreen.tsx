import { isActive, paramSpecs } from '@tabular-studio/registry';
import { useState } from 'react';
import { ParamEditor } from '../components/ParamEditor';
import { SettingsSearch } from '../components/SettingsSearch';
import { TrySeveral } from '../components/train/TrySeveral';
import { Notice } from '../components/ui';
import { FAMILIES, asParams, choose, modelInfo, modelsFor, type Preset } from '../pipeline/models';
import { useProject, type ModelChoice } from '../state/project';
import { recordEdit } from '../state/suggestions';
import { useUi } from '../state/ui';
import { preflight } from '../training/run';

const PRESETS: [Preset, string][] = [
  ['fast', 'Fast'],
  ['balanced', 'Balanced'],
  ['accurate', 'Accurate'],
];
const MARKER: Record<string, string> = { default: 'default', user: 'you', suggested: 'suggestion' };

const show = (v: unknown): string =>
  v === null || v === undefined ? 'not set' : Array.isArray(v) ? v.join(', ') : String(v);

/**
 * The settings a person gave each model, kept while they try others, so going back to a model does
 * not throw away a search or a careful edit. It lasts for the visit and is keyed by the file.
 */
const remembered = new Map<string, ModelChoice>();

export function ModelScreen() {
  const project = useProject();
  const [restored, setRestored] = useState<string | null>(null);
  const keyOf = (algorithm: string): string =>
    `${project.dataset?.name ?? ''}|${project.dataset?.profile.rows ?? 0}|${algorithm}`;
  const mode = useUi((u) => u.mode);
  const { goal, model } = project;
  const task = goal === 'number' ? 'regression' : 'classification';

  if (goal === 'groups')
    return (
      <Notice kind="info">
        Grouping rows by similarity arrives in a later version. For now this tool predicts a number
        or a category. Go back to the first screen to change what you want to find out.
      </Notice>
    );

  const options = modelsFor(goal);
  const info = model ? modelInfo(model.algorithm) : undefined;
  const set = (change: ModelChoice | null, label: string): void => {
    recordEdit(label);
    useProject.setState({ model: change });
  };

  const setPreset = (preset: Preset): void => {
    if (!model || !info) return;
    const keep = Object.fromEntries(
      Object.entries(model.params).filter(
        ([k, p]) => p.source === 'user' && !(k in info.presets[preset]),
      ),
    );
    set(
      { ...model, preset, params: { ...keep, ...asParams(info.presets[preset], 'suggested') } },
      `Use the ${preset} preset`,
    );
  };

  const specs = model ? paramSpecs('model', model.algorithm, task) : {};
  const valueOf = (name: string): unknown =>
    model?.params[name]?.value ?? specs[name]?.default ?? null;
  const shown = Object.entries(specs).filter(
    ([name, spec]) =>
      name !== 'algorithm' &&
      name !== 'preset' &&
      isActive(spec, valueOf) &&
      (mode === 'expert' || spec.level === 'basic'),
  );
  const { guard } = preflight();

  const settingsCard =
    model && info ? (
      <section className="card stack" aria-label="Settings">
        {restored === info.name && (
          <Notice kind="info">
            Your earlier settings for {info.name} are back. Choose a preset to start again from its
            defaults.
          </Notice>
        )}
        <div className="row-between">
          <h2>Settings for {info.name}</h2>
          {Object.keys(info.presets.balanced).length > 0 && (
            <div className="seg" role="group" aria-label="Preset">
              {PRESETS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={model.preset === id ? 'on' : ''}
                  onClick={() => setPreset(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="muted">This model has no settings to choose.</p>
        ) : (
          <div className="param-grid">
            {shown.map(([name, spec]) => {
              const source = model.params[name]?.source ?? 'default';
              return (
                <div key={name} className="param-row">
                  <label htmlFor={`m-${name}`}>
                    <strong>{spec.label}</strong>
                    {mode === 'expert' && <code className="small"> {name}</code>}
                    <span className="muted small block">{spec.help}</span>
                  </label>
                  <ParamEditor
                    id={`m-${name}`}
                    spec={spec}
                    value={valueOf(name)}
                    onChange={(v) =>
                      set(
                        {
                          ...model,
                          params: {
                            ...model.params,
                            [name]: { value: v as never, source: 'user' },
                          },
                        },
                        `Change “${spec.label}”`,
                      )
                    }
                  />
                  <span
                    className={`marker ${source}`}
                    title={`Value comes from: ${MARKER[source]}`}
                  >
                    {MARKER[source]}
                  </span>
                  {mode === 'expert' && (
                    <span className="muted small mono">default {show(spec.default)}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {guard.warning && <Notice kind="warn">{guard.warning}</Notice>}
        {guard.blocking && <Notice kind="error">{guard.blocking}</Notice>}
      </section>
    ) : null;

  return (
    <div className="stack">
      <p className="muted">
        Start with a simple model: it sets the bar the others have to beat. You can train as many as
        you like and compare them on the next screens.
      </p>
      <TrySeveral />
      <div role="radiogroup" aria-label="Model" className="stack">
        {FAMILIES.map((family) => {
          const members = options.filter((m) => family.ids.includes(m.id));
          if (members.length === 0) return null;
          const holdsChoice = members.some((m) => m.id === model?.algorithm);
          return (
            <section key={family.title} className="family" aria-label={family.title}>
              <h2 className="family-title">{family.title}</h2>
              <p className="muted small">{family.about}</p>
              <div className="choices">
                {members.map((m) => {
                  const on = model?.algorithm === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={`choice model-choice ${on ? 'on' : ''}`}
                      onClick={() => {
                        if (model && model.algorithm !== m.id)
                          remembered.set(keyOf(model.algorithm), model);
                        const earlier =
                          model?.algorithm === m.id ? undefined : remembered.get(keyOf(m.id));
                        set(earlier ?? choose(m.id), `Choose ${m.name}`);
                        setRestored(
                          earlier &&
                            JSON.stringify(earlier.params) !== JSON.stringify(choose(m.id).params)
                            ? m.name
                            : null,
                        );
                      }}
                    >
                      <strong>
                        {m.name}
                        {m.baseline && <span className="tag">recommended first run</span>}
                      </strong>
                      <span className="muted">{m.strength}</span>
                      <span className="muted small">
                        Library: <code>{m.official}</code>
                      </span>
                      <span className="muted small">Suits: {m.suits}</span>
                      <span className="muted small">
                        You will see: {m.watch ?? 'the scores at the end. It trains in one step.'}
                      </span>
                    </button>
                  );
                })}
              </div>
              {holdsChoice && settingsCard}
            </section>
          );
        })}
      </div>
      {options.length === 0 && <Notice kind="warn">Choose what you want to find out first.</Notice>}

      {model && (
        <SettingsSearch
          onUse={(settings) =>
            set(
              {
                ...model,
                params: {
                  ...model.params,
                  ...Object.fromEntries(
                    Object.entries(settings).map(([k, v]) => [
                      k,
                      { value: v as never, source: 'user' as const },
                    ]),
                  ),
                },
              },
              'Use the settings found by the search',
            )
          }
        />
      )}
      <p className="muted small">
        Grouping rows (clustering) and time series arrive in a later version.
      </p>
    </div>
  );
}
