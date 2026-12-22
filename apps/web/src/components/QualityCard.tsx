import type { DatasetProfile } from '@tabular-studio/engine-client';
import { qualityOf } from '../pipeline/quality';

const MARK = { good: '✓', note: '·', warn: '!' } as const;
const SAYS = { good: 'fine', note: 'worth knowing', warn: 'worth fixing' } as const;

/** A first look at how clean the file is, before anything is changed. */
export function QualityCard({
  profile,
  roles,
}: {
  profile: DatasetProfile;
  roles: Record<string, string>;
}) {
  const target = profile.target;
  const q = qualityOf(profile, roles, target);
  return (
    <section className="card quality" aria-label="How the file looks">
      <h2>How the file looks</h2>
      <p className="muted">
        {q.rows.toLocaleString('en-GB')} rows, {q.columns} columns. This is the file as it was read,
        before anything below is changed.
      </p>
      <ul className="plain quality-list">
        {q.notes.map((n) => (
          <li key={n.key} className={`quality-${n.level}`}>
            <span className="quality-mark" aria-hidden="true">
              {MARK[n.level]}
            </span>
            <span className="sr-only">{SAYS[n.level]}: </span>
            {n.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
