import { useCallback, useEffect, useRef } from 'react';

const TICK_MS = 30_000;
/** With nothing to send, coming back to the app does not download everything again within this time. */
const FRESH_MS = 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;

/**
 * Decides when to sync. `run` does one sync and resolves to false when it failed.
 * Returns `syncNow`, for changes just made and for the Retry button: it never waits.
 */
export function useAutoSync(run: () => Promise<boolean>, enabled: boolean, pendingCount: number) {
  const state = useRef({ busy: false, again: false, lastSuccess: 0, failures: 0, retryAt: 0 });
  const runRef = useRef(run);
  const pendingRef = useRef(pendingCount);
  runRef.current = run;
  pendingRef.current = pendingCount;

  const syncNow = useCallback(async () => {
    const s = state.current;
    if (s.busy) {
      s.again = true; // A change made mid-sync goes out as soon as this one ends.
      return;
    }
    s.busy = true;
    try {
      do {
        s.again = false;
        const ok = await runRef.current();
        s.failures = ok ? 0 : s.failures + 1;
        if (ok) s.lastSuccess = Date.now();
        s.retryAt = ok ? 0 : Date.now() + Math.min(TICK_MS * 2 ** (s.failures - 1), MAX_BACKOFF_MS);
      } while (s.again && s.failures === 0);
    } finally {
      s.busy = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      state.current.lastSuccess = 0; // Coming back online or signing in again always syncs.
      return;
    }
    const syncIfNeeded = () => {
      const s = state.current;
      const stale = Date.now() - s.lastSuccess > FRESH_MS;
      if (pendingRef.current > 0 || stale) void syncNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncIfNeeded();
    };
    const timer = setInterval(() => {
      const s = state.current;
      if (Date.now() < s.retryAt || document.visibilityState !== 'visible') return;
      // Changes waiting go out at once; otherwise the screen refreshes itself so other devices' sales appear.
      if (pendingRef.current > 0 || Date.now() - s.lastSuccess > FRESH_MS) void syncNow();
    }, TICK_MS);

    syncIfNeeded();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      clearInterval(timer);
    };
  }, [enabled, syncNow]);

  return syncNow;
}
