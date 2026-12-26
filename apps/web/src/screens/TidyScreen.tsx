import { QualityCard } from '../components/QualityCard';
import { tidyFixes, withAllFixes } from '../pipeline/tidy';
import { invalidateSplit } from '../state/actions';
import { useProject, type TidyChoices } from '../state/project';

export function TidyScreen() {
  const project = useProject();
  const { dataset, roles, tidy, update } = project;
  if (!dataset) return <p className="muted">Add a file first.</p>;
  const fixes = tidyFixes(project);
  const change = (next: TidyChoices): void => {
    update({ tidy: next });
    invalidateSplit();
  };

  return (
    <div className="stack">
      <QualityCard profile={dataset.profile} roles={roles} />
      {fixes.length === 0 ? (
        <p className="notice info">
          Nothing needs tidying. Duplicates, empty rows and columns that never change were not
          found. You can continue.
        </p>
      ) : (
        <div className="row-between">
          <p className="muted">
            These fixes do not learn anything from the data, so they are safe to do before the
            split.{' '}
            {fixes.some((fix) => fix.required)
              ? 'Rows without a value to predict have to go. The rest is optional.'
              : 'Each one is optional.'}
          </p>
          <button
            type="button"
            data-guide-for="tidy"
            onClick={() => change(withAllFixes(tidy, fixes))}
          >
            Apply all suggested
          </button>
        </div>
      )}
      {fixes.map((fix) => (
        <label key={fix.key} className={`card tidy-card ${fix.on ? 'on' : ''}`}>
          <input
            type="checkbox"
            checked={fix.on}
            onChange={(e) => change(fix.set(tidy, e.target.checked))}
          />
          <span>
            <strong>{fix.title}</strong>
            <span className="muted block">{fix.detail}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
