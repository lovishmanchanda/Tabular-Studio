import { useEffect, useState } from 'react';
import { onAPhone } from '../state/support';

const KEY = 'tabular-studio.phone.ok';
const read = (): boolean => {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * On a phone, says plainly that a computer works much better, and lets the person carry on anyway.
 * The tables, charts and training views are made for a wide screen, and the engine needs memory a
 * phone often does not have to spare.
 */
export function PhoneNotice() {
  const [phone, setPhone] = useState(onAPhone);
  const [dismissed, setDismissed] = useState(read);
  useEffect(() => {
    const update = (): void => setPhone(onAPhone());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  if (!phone || dismissed) return null;
  return (
    <div className="phone-notice" role="note">
      <p>
        <strong>For a much better experience, open Tabular Studio on a computer or laptop.</strong>{' '}
        On a phone the tables and charts are cramped, training is slower, and the browser can run
        out of memory with a large file. You can carry on here, and your work is saved on this
        device.
      </p>
      <button
        type="button"
        onClick={() => {
          try {
            sessionStorage.setItem(KEY, '1');
          } catch {
            /* the notice then comes back on the next page, which is acceptable */
          }
          setDismissed(true);
        }}
      >
        Carry on here
      </button>
    </div>
  );
}
