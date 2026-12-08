import { useCallback, useState } from 'react';

const PREFIX = 'jff:ui:';

export function readPersisted<T>(key: string, fallback: T): T {
  try {
    const raw = window.sessionStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    // Merge objects so a newly added field never comes back undefined from an older saved value.
    if (
      fallback !== null &&
      typeof fallback === 'object' &&
      !Array.isArray(fallback) &&
      parsed !== null &&
      typeof parsed === 'object'
    ) {
      return { ...fallback, ...(parsed as object) } as T;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writePersisted<T>(key: string, value: T): void {
  try {
    window.sessionStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage can be full or blocked (private mode); the UI keeps working without it.
  }
}

/**
 * useState that survives the page being unmounted (switching to Billing and back) and page
 * reloads within the tab. Pages are mounted conditionally in App.tsx, so plain useState
 * would reset every filter each time you leave the page.
 */
export function usePersistentState<T>(key: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() =>
    readPersisted(key, typeof initial === 'function' ? (initial as () => T)() : initial)
  );
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        writePersisted(key, resolved);
        return resolved;
      });
    },
    [key]
  );
  return [value, set] as const;
}
