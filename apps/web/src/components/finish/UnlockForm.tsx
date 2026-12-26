import { useState } from 'react';
import { Notice } from '../ui';

/** Asks for the written reason that opening the test rows again needs. */
export function UnlockForm({
  busy,
  warning,
  button,
  onGo,
  onCancel,
}: {
  busy: boolean;
  warning: string;
  button: string;
  onGo: (reason: string) => void;
  onCancel?: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <div className="stack">
      <Notice kind="warn">{warning}</Notice>
      <label className="field">
        <span className="field-label">Reason</span>
        <textarea
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="For example: the file was corrected and the model trained again"
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy || reason.trim().length < 5}
          onClick={() => onGo(reason)}
        >
          {busy ? 'Working…' : button}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
