import { SCREENS, screenIndex } from '../screens';
import type { useGuide } from '../state/guide';
import { useUi } from '../state/ui';

/** The guide's card at the top of a screen: where you are, why it matters and what to do now. */
export function Guide({ about, text }: NonNullable<ReturnType<typeof useGuide>>) {
  const { screen, setGuide } = useUi();
  const step = screenIndex(screen) + 1;
  return (
    <section className="guide" aria-label="Guide">
      <p className="muted small">
        Step {step} of {SCREENS.length}
      </p>
      <p>{about}</p>
      <p role="status">
        <strong>{text}</strong>
      </p>
      <button type="button" className="quiet" onClick={() => setGuide(false)}>
        {step === SCREENS.length ? 'Finish the guide' : 'End the guide'}
      </button>
    </section>
  );
}
