import markUrl from '../assets/tabular-studio-mark.svg';
import { useDock } from '../state/dock';
import { useUi, type Mode, type ThemeChoice } from '../state/ui';

export function TopBar({
  projectName,
  saveStatus,
  engineLabel,
  onSaveFile,
  onHelp,
}: {
  projectName: string;
  saveStatus: string;
  engineLabel: string;
  onSaveFile: () => void;
  onHelp: () => void;
}) {
  const { mode, setMode, theme, setTheme } = useUi();
  const modes: Mode[] = ['guided', 'expert'];
  const { panel, toggle } = useDock();
  return (
    <header className="topbar">
      <div className="brand">
        <img src={markUrl} alt="" width={20} height={20} />
        <span className="wordmark">Tabular Studio</span>
      </div>
      <div className="project-name" title="Project name">
        {projectName}
      </div>
      <div className="topbar-right">
        <div className="seg" role="group" aria-label="Mode">
          {modes.map((m) => (
            <button
              key={m}
              type="button"
              className={mode === m ? 'on' : ''}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m === 'guided' ? 'Guided' : 'Expert'}
            </button>
          ))}
        </div>
        <label className="theme-picker">
          <span className="sr-only">Theme</span>
          <select value={theme} onChange={(e) => setTheme(e.target.value as ThemeChoice)}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <button
          type="button"
          aria-pressed={panel === 'data'}
          aria-label="Data and versions"
          onClick={() => toggle('data')}
          title="See the data as it changes, and go back to an earlier version"
        >
          <span className="label-long">Data and versions</span>
          <span className="label-short" aria-hidden="true">
            Data
          </span>
        </button>
        {mode === 'expert' && (
          <button
            type="button"
            aria-pressed={panel === 'code'}
            onClick={() => toggle('code')}
            title="Write your own Python for the table"
          >
            Code
          </button>
        )}
        <button type="button" onClick={onHelp}>
          Help
        </button>
        <button
          type="button"
          aria-label="Save project file"
          onClick={onSaveFile}
          title="Download the choices made so far as a file (the data is not included)"
        >
          <span className="label-long">Save project file</span>
          <span className="label-short" aria-hidden="true">
            Save
          </span>
        </button>
        <span className="status-text" role="status">
          {saveStatus}
        </span>
        <span className="pill" title="Where the work runs">
          {engineLabel}
        </span>
      </div>
    </header>
  );
}
