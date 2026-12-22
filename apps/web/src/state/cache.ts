import type { Engine } from '@tabular-studio/engine-client';
import { getEngine } from './engine';
import { getKv } from './persist';

/**
 * Keeps the results of the early steps on this device between visits, so reopening a project does
 * not have to run them again. Entries are keyed by the step's hash, which includes the file's
 * fingerprint, so an entry can never be used for different data or different settings.
 */
const INDEX = 'cache:index';
const entryKey = (key: string): string => `cache:${key}`;
/** The most the saved cache may take; the entries used longest ago go first. */
export const CACHE_BUDGET_BYTES = 200 * 1024 * 1024;

type Index = Record<string, { size: number; at: number }>;
type CacheEngine = Pick<Engine, 'cacheKeys' | 'cacheExport' | 'cacheImport'>;

let saving: Promise<void> = Promise.resolve();
let blocked = false;

async function readIndex(): Promise<Index> {
  return (await getKv().get<Index>(INDEX)) ?? {};
}

/**
 * Puts saved entries back into the engine for the steps about to run. Does nothing if storage or
 * the engine fails: a missing cache only costs time.
 */
export async function restoreCache(
  hashes: Record<string, string>,
  engine: CacheEngine = getEngine(),
): Promise<number> {
  try {
    const index = await readIndex();
    const wanted = [...new Set(Object.values(hashes))].filter((k) => index[k]);
    if (wanted.length === 0) return 0;
    const have = new Set(await engine.cacheKeys());
    let restored = 0;
    for (const key of wanted) {
      if (have.has(key)) continue;
      const blob = await getKv().get<Uint8Array>(entryKey(key));
      if (blob && (await engine.cacheImport(key, blob))) {
        restored++;
        index[key] = { size: index[key]?.size ?? blob.length, at: Date.now() };
      }
    }
    if (restored > 0) await getKv().set(INDEX, index);
    return restored;
  } catch {
    return 0;
  }
}

/** Saves the engine's new entries, then drops the oldest saved ones above the size limit. */
export function saveCache(
  engine: CacheEngine = getEngine(),
  budget = CACHE_BUDGET_BYTES,
): Promise<void> {
  saving = saving.then(async () => {
    if (blocked) return;
    try {
      const kv = getKv();
      const index = await readIndex();
      for (const key of await engine.cacheKeys()) {
        if (index[key]) {
          index[key] = { size: index[key].size, at: Date.now() };
          continue;
        }
        const blob = await engine.cacheExport(key);
        if (!blob) continue;
        await kv.set(entryKey(key), blob);
        index[key] = { size: blob.length, at: Date.now() };
      }
      let total = Object.values(index).reduce((sum, e) => sum + e.size, 0);
      for (const [key, e] of Object.entries(index).sort((a, b) => a[1].at - b[1].at)) {
        if (total <= budget) break;
        await kv.del(entryKey(key));
        delete index[key];
        total -= e.size;
      }
      await kv.set(INDEX, index);
    } catch {
      // Storage full or unavailable: stop trying for this visit instead of failing every run.
      blocked = true;
    }
  });
  return saving;
}

/** For tests. */
export function resetCacheState(): void {
  blocked = false;
  saving = Promise.resolve();
}
