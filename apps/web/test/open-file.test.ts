import type { LoadSettings, OpenedFile } from '@tabular-studio/engine-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEarlyPipeline } from '../src/pipeline/build';
import { projectFromFile, toProjectFile } from '../src/project/file';
import { expectSettings, openFile, reloadWithSettings } from '../src/state/actions';
import { getEngine } from '../src/state/engine';
import { initialProject, useProject } from '../src/state/project';
import { col, profileOf } from './helpers';

vi.mock(import('../src/state/engine'), async (original) => ({
  ...(await original()),
  getEngine: vi.fn(),
}));

/** The columns of each sheet of the fake workbook. */
const SHEETS: Record<string, string[]> = { Homes: ['area', 'price'], People: ['age', 'town'] };
let asked: LoadSettings[];

const file = { name: 'homes.xlsx', bytes: new ArrayBuffer(4), source: 'file' as const };
const state = () => useProject.getState();

beforeEach(() => {
  asked = [];
  expectSettings({});
  useProject.setState(initialProject());
  vi.mocked(getEngine).mockReturnValue({
    openFile: (_file: unknown, settings: LoadSettings): Promise<OpenedFile> => {
      asked.push(settings);
      const sheet = settings.sheet ?? 'Homes';
      return Promise.resolve({
        profile: profileOf((SHEETS[sheet] ?? []).map((name) => col(name))),
        settings: { ...settings, sheet, skipRows: settings.skipRows ?? 2 },
        sheets: Object.keys(SHEETS),
      });
    },
  } as unknown as ReturnType<typeof getEngine>);
});

describe('opening a spreadsheet', () => {
  it('keeps what the engine worked out, and puts it in the pipeline', async () => {
    await openFile(file);
    expect(state().dataset).toMatchObject({
      settings: { sheet: 'Homes', skipRows: 2 },
      sheets: ['Homes', 'People'],
    });
    useProject.setState({ goal: 'number', roles: { area: 'feature', price: 'target' } });
    expect(buildEarlyPipeline(state()).pipeline.nodes[0]?.params).toEqual({
      sheet: { value: 'Homes', source: 'user' },
      skipRows: { value: 2, source: 'user' },
    });
    expect(buildEarlyPipeline(state()).issues).toEqual([]);
  });

  it('starts the choices again on another sheet, and keeps them on the same one', async () => {
    await openFile(file);
    useProject.setState({ roles: { area: 'feature', price: 'target' } });
    await reloadWithSettings({ sheet: 'Homes', skipRows: 1 });
    expect(state().roles).toEqual({ area: 'feature', price: 'target' });
    await reloadWithSettings({ sheet: 'People' });
    expect(state().roles).toEqual({ age: 'feature', town: 'feature' });
  });
});

describe('adding the data back to a project file', () => {
  it('restores the choices, and reads the file as it was read before', async () => {
    await openFile(file, { sheet: 'People', skipRows: 3 });
    useProject.setState({
      goal: 'category',
      roles: { age: 'feature', town: 'target' },
      tidy: { dropDuplicates: true, dropMissingTarget: false, dropColumns: [] },
    });
    const saved = projectFromFile(JSON.parse(JSON.stringify(toProjectFile(state()))));

    useProject.setState(saved.project);
    expectSettings(saved.settings);
    await openFile(file);
    expect(asked.at(-1)).toEqual({ sheet: 'People', skipRows: 3 });
    expect(state().roles).toEqual({ age: 'feature', town: 'target' });
    expect(state().tidy.dropDuplicates).toBe(true);

    // only the first file is read that way
    await openFile(file);
    expect(asked.at(-1)).toEqual({});
  });
});
