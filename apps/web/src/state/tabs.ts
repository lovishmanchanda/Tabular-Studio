import { create } from 'zustand';

/**
 * Whether Tabular Studio is open in another tab of this browser. Two tabs save to the same storage, and the
 * last save wins, so the second tab warns. A Web Lock held for the life of the tab is the signal.
 */
export const useTabs = create<{ other: boolean }>(() => ({ other: false }));

let started = false;

export function watchOtherTabs(): void {
  if (started || typeof navigator === 'undefined' || !navigator.locks) return;
  started = true;
  void navigator.locks.request('tabular-studio-open', { ifAvailable: true }, (lock) => {
    if (!lock) {
      useTabs.setState({ other: true });
      return undefined;
    }
    // Hold the lock until this tab closes; a promise that never settles does that.
    return new Promise<never>(() => undefined);
  });
}
