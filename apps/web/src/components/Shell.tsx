import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SCREENS, screenDef } from '../screens';
import { useEngine } from '../state/engine';
import { nearlyFull, useStorageUse } from '../state/meter';
import { useGuide } from '../state/guide';
import { useTabs } from '../state/tabs';
import { useUi } from '../state/ui';
import { DOCK_MIN, useDock } from '../state/dock';
import { CodeWindow } from './CodeWindow';
import { DataWindow } from './DataWindow';
import { Guide } from './Guide';
import { Help } from './Help';
import { PhoneNotice } from './PhoneNotice';
import { Stepper } from './Stepper';
import { SuggestionsPanel } from './SuggestionsPanel';
import { TopBar } from './TopBar';

export interface ShellProps {
  projectName: string;
  saveStatus: string;
  engineLabel: string;
  onSaveFile: () => void;
  /** Text for the banner under the top bar, naming the next step. */
  nextStep: string;
  /** Why the Next button is not available yet, if it is not. */
  blocked?: string | undefined;
  /** A problem from the last action, shown above the screen. */
  error?: string | null | undefined;
  busy?: boolean | undefined;
  onNext: () => void;
  children: ReactNode;
}

export function Shell({
  projectName,
  saveStatus,
  engineLabel,
  onSaveFile,
  nextStep,
  blocked,
  error,
  busy,
  onNext,
  children,
}: ShellProps) {
  const { screen, back } = useUi();
  const mode = useUi((s) => s.mode);
  const dock = useDock((d) => d.panel);
  const dockHeight = useDock((d) => d.height);
  const setDockHeight = useDock((d) => d.setHeight);
  // The window may take at most 60% of the screen, so the page above it stays usable.
  const dockMax = (): number => Math.max(DOCK_MIN, Math.round(window.innerHeight * 0.6));
  const resizeDock = (height: number): void =>
    setDockHeight(Math.min(dockMax(), Math.max(DOCK_MIN, Math.round(height))));
  const startDockDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    const startY = e.clientY;
    const startHeight = dockHeight;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent): void => resizeDock(startHeight + (startY - m.clientY));
    const stop = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', stop);
      target.removeEventListener('pointercancel', stop);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
  };
  const showDock = dock === 'data' || (dock === 'code' && mode === 'expert');
  const [panelOpen, setPanelOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const def = screenDef(screen);
  const guide = useGuide();
  const notice = useEngine((s) => s.notice);
  const enginePhase = useEngine((s) => s.phase);
  const engineError = useEngine((s) => s.error);
  const otherTab = useTabs((s) => s.other);
  const full = nearlyFull(useStorageUse((s) => s.use));
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  // Moving to another screen puts keyboard and screen-reader focus on its title, not on the old button.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [screen]);
  return (
    <div
      className={`shell${showDock ? ' dock-open' : ''}`}
      data-guide={guide?.mark}
      style={showDock ? ({ '--dock-height': `${dockHeight}px` } as React.CSSProperties) : undefined}
    >
      <a className="skip-link" href="#main">
        Skip to the page
      </a>
      <TopBar
        projectName={projectName}
        saveStatus={saveStatus}
        engineLabel={engineLabel}
        onSaveFile={onSaveFile}
        onHelp={() => setHelpOpen(true)}
      />
      <Help open={helpOpen} onClose={() => setHelpOpen(false)} />
      <Stepper />
      <main className="main" id="main" tabIndex={-1}>
        <PhoneNotice />
        {enginePhase === 'error' && (
          <div className="notice error" role="alert">
            <p>
              <strong>The engine has stopped.</strong> {engineError ?? 'It stopped unexpectedly.'}{' '}
              Your choices and runs are saved on this device, so nothing is lost. Reload the page,
              then choose Continue.
            </p>
            <div className="row">
              <button type="button" className="primary" onClick={() => window.location.reload()}>
                Reload the page
              </button>
            </div>
          </div>
        )}
        {notice && (
          <div className="toast-line" role="status">
            <p>{notice}</p>
          </div>
        )}
        {(otherTab || full) && (
          <div className="status-strip" role="status">
            {otherTab && (
              <p>
                Tabular Studio is also open in another tab. Both tabs save to the same place, so the
                one that saves last wins. Use one tab at a time.
              </p>
            )}
            {full && (
              <p>
                The browser’s storage for this site is nearly full. Delete runs you no longer need
                on the Compare screen, or save a project file.
              </p>
            )}
          </div>
        )}
        {guide ? (
          <Guide {...guide} />
        ) : (
          <div className="banner" role="note">
            {nextStep}
          </div>
        )}
        <div className="main-head">
          <h1 ref={heading} tabIndex={-1}>
            {def.title}
          </h1>
          <button
            type="button"
            className="panel-toggle"
            onClick={() => setPanelOpen((o) => !o)}
            aria-expanded={panelOpen}
          >
            Suggestions
          </button>
        </div>
        <p className="purpose">{def.purpose}</p>
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <div className="screen">{children}</div>
        <div className="bottom-bar">
          <button type="button" onClick={back} disabled={screen === 'project'}>
            Back
          </button>
          <div className="bottom-right">
            {blocked && (
              <span className="blocked-reason" role="status">
                {blocked}
              </span>
            )}
            {screen !== SCREENS[SCREENS.length - 1]?.id && (
              <button
                type="button"
                className="primary"
                data-guide-for="next"
                onClick={onNext}
                aria-disabled={Boolean(blocked) || Boolean(busy)}
              >
                {busy ? 'Working…' : 'Next'}
              </button>
            )}
          </div>
        </div>
      </main>
      {showDock && (
        <section
          className="dock"
          aria-label={dock === 'data' ? 'Data and versions' : 'Your own code'}
        >
          <div
            className="dock-handle"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Height of this window. Drag it, or use the up and down arrow keys."
            aria-valuemin={DOCK_MIN}
            aria-valuemax={dockMax()}
            aria-valuenow={dockHeight}
            tabIndex={0}
            onPointerDown={startDockDrag}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                resizeDock(dockHeight + 24);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                resizeDock(dockHeight - 24);
              }
            }}
          />
          <div className="dock-body">{dock === 'data' ? <DataWindow /> : <CodeWindow />}</div>
        </section>
      )}
      <SuggestionsPanel screen={screen} open={panelOpen} />
    </div>
  );
}
