/** What this browser can and cannot do for Tabular Studio, in words a person can act on. */
export interface Support {
  /** Why Tabular Studio cannot run here at all, or null. */
  blocking: string | null;
  /** Things that work but with a catch. */
  warnings: string[];
}

interface Env {
  WebAssembly?: unknown;
  Worker?: unknown;
  indexedDB?: unknown;
  isSecureContext?: boolean;
  crypto?: { subtle?: unknown };
  crossOriginIsolated?: boolean;
  SharedArrayBuffer?: unknown;
}

const BROWSERS = 'Use a recent Chrome or Edge on a computer.';

/** Pure, so the messages can be tested: pass the browser's own globals. */
export function checkSupport(env: Env): Support {
  if (!env.WebAssembly)
    return {
      blocking: `This browser cannot run the Python engine (WebAssembly is missing). ${BROWSERS}`,
      warnings: [],
    };
  if (!env.Worker)
    return {
      blocking: `This browser cannot run background workers, which the engine needs. ${BROWSERS}`,
      warnings: [],
    };
  if (env.isSecureContext === false || !env.crypto?.subtle)
    return {
      blocking:
        'This page is not on a secure address, so the browser withholds what Tabular Studio needs. Open it over https, or from localhost.',
      warnings: [],
    };
  const warnings: string[] = [];
  if (!env.indexedDB)
    warnings.push(
      'This browser blocks storage, so your work cannot be saved between visits. Download a project file to keep your choices.',
    );
  if (!env.crossOriginIsolated || !env.SharedArrayBuffer)
    warnings.push(
      'This page is not isolated from other sites, so Stop has to restart the engine, which takes a few seconds.',
    );
  return { blocking: null, warnings };
}

export const currentSupport = (): Support => checkSupport(globalThis as unknown as Env);

interface PhoneEnv {
  innerWidth?: number;
  userAgent?: string;
  userAgentData?: { mobile?: boolean } | undefined;
}

/** Whether this looks like a phone: a narrow window, or a browser that says it is a mobile one. */
export function isPhone(env: PhoneEnv): boolean {
  if (env.userAgentData?.mobile === true) return true;
  if (typeof env.innerWidth === 'number' && env.innerWidth < 768) return true;
  return /Android.+Mobile|iPhone|iPod|Windows Phone/i.test(env.userAgent ?? '');
}

export const onAPhone = (): boolean =>
  isPhone({
    innerWidth: globalThis.innerWidth,
    userAgent: globalThis.navigator?.userAgent ?? '',
    userAgentData: (globalThis.navigator as unknown as { userAgentData?: { mobile?: boolean } })
      ?.userAgentData,
  });
