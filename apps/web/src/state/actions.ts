import type { LoadSettings } from '@tabular-studio/engine-client';
import { defaultRoles } from '../pipeline/guess';
import { getEngine } from './engine';
import { requestRun, setFileSource } from './run';
import { DEFAULT_SPLIT, DEFAULT_TIDY, useProject, type DatasetInfo } from './project';
import { useUi } from './ui';

/** What a file chooser offers: text tables, and the spreadsheets the engine can read. */
export const DATA_FILES = '.csv,.tsv,.txt,.xlsx,.xlsm,.xlsb,.xls,.ods,text/csv,text/plain';

/** Bytes of the open file, kept so changing the load settings can read it again. */
let openFileBytes: {
  name: string;
  bytes: ArrayBuffer;
  source: DatasetInfo['source'];
  sampleId?: string;
} | null = null;

/** How the next file should be read, when a project file says so. */
let expected: LoadSettings = {};
export function expectSettings(settings: LoadSettings): void {
  expected = settings;
}

/** Anything changed before the split makes the earlier split result stale. */
export function invalidateSplit(): void {
  useProject.setState({ splitResult: null });
  useUi.getState().markUndone('split');
}

export async function openFile(
  file: { name: string; bytes: ArrayBuffer; source: DatasetInfo['source']; sampleId?: string },
  wanted: LoadSettings = expected,
): Promise<void> {
  const { profile, settings, sheets } = await getEngine().openFile(file, wanted);
  openFileBytes = file;
  expected = {};
  // Choices fit the file when they were made for the same columns: by an earlier copy of it, or by
  // the project file it is being added back to.
  const previous = useProject.getState();
  const sameShape =
    Object.keys(previous.roles).length === profile.columns.length &&
    profile.columns.every((c) => Object.hasOwn(previous.roles, c.name));
  useProject.setState({
    dataset: {
      name: file.name,
      source: file.source,
      ...(file.sampleId ? { sampleId: file.sampleId } : {}),
      settings,
      sheets,
      profile,
    },
    roles: sameShape ? previous.roles : defaultRoles(profile),
    ...(sameShape ? {} : { tidy: { ...DEFAULT_TIDY }, split: { ...DEFAULT_SPLIT } }),
  });
  invalidateSplit();
}

/** The open file's bytes, for saving the project on this device. */
export function getOpenFile(): {
  name: string;
  bytes: ArrayBuffer;
  source: DatasetInfo['source'];
  sampleId?: string;
} | null {
  return openFileBytes;
}

export async function reloadWithSettings(settings: LoadSettings): Promise<void> {
  if (!openFileBytes) return;
  await openFile(openFileBytes, settings);
}

/** Runs the steps for the current choices and stores the part sizes and the profiles. */
export async function runSplit(): Promise<void> {
  await requestRun();
}

setFileSource(() => openFileBytes?.bytes ?? null);
