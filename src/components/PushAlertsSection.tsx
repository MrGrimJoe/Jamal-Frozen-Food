import React, { useCallback, useEffect, useState } from 'react';
import {
  disablePush,
  enablePush,
  loadPushState,
  needsHomeScreenInstall,
  savePushPrefs,
  sendTestPush,
  type PushPrefs,
  type PushState,
} from '../lib/pushClient.ts';

interface Props {
  authToken: string | null;
  isOnline: boolean;
}

const Row: React.FC<{ label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }> = ({
  label,
  hint,
  checked,
  disabled,
  onChange,
}) => (
  <label className="flex items-start gap-3 py-2.5 min-h-[44px] cursor-pointer">
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      className="mt-0.5 h-5 w-5 accent-[#4C1D95]"
    />
    <span className="text-sm text-ink">
      {label}
      {hint && <span className="block text-xs text-ink-3">{hint}</span>}
    </span>
  </label>
);

export const PushAlertsSection: React.FC<Props> = ({ authToken, isOnline }) => {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!isOnline) return;
    try {
      setState(await loadPushState(authToken));
    } catch {
      setState(null);
    }
  }, [authToken, isOnline]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (task: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await task();
      if (done) setMessage(done);
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const setPref = (patch: Partial<PushPrefs>) => {
    if (!state?.endpoint) return;
    void run(() => savePushPrefs(authToken, state.endpoint as string, patch));
  };

  const installNeeded = typeof navigator !== 'undefined' && needsHomeScreenInstall();

  return (
    <section className="space-y-2">
      <h2 className="px-1 font-display text-[15px] font-semibold text-ink">Alerts on this phone</h2>
      <div className="bg-surface border border-ink/[0.07] rounded-2xl p-5 space-y-3">
        {installNeeded ? (
          <p className="text-sm text-ink-2">
            On iPhone, add this app to your Home Screen first (Share, then Add to Home Screen), then open it from there to turn on alerts.
          </p>
        ) : state && !state.supported ? (
          <p className="text-sm text-ink-2">This browser can't show alerts. Try Chrome on Android or the installed app.</p>
        ) : !isOnline ? (
          <p className="text-sm text-ink-2">Connect to the internet to change alert settings.</p>
        ) : (
          <>
            <p className="text-xs text-ink-3">
              A short alert for every sale, and one summary at 10:30 PM listing what is out of stock and running low.
            </p>
            <Row
              label="Alerts on this phone"
              checked={Boolean(state?.subscribed)}
              disabled={busy || !state}
              onChange={(on) => void run(() => (on ? enablePush(authToken) : disablePush(authToken)))}
            />
            {state?.subscribed && state.prefs && (
              <div className="pl-8 border-l border-ink/10 ml-2.5">
                <Row label="Every sale" checked={state.prefs.sale_alerts} disabled={busy} onChange={(v) => setPref({ sale_alerts: v })} />
                <Row label="10:30 PM stock summary" checked={state.prefs.daily_summary} disabled={busy} onChange={(v) => setPref({ daily_summary: v })} />
                <Row
                  label="Also alert for sales made on this phone"
                  checked={state.prefs.own_sales}
                  disabled={busy}
                  onChange={(v) => setPref({ own_sales: v })}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => sendTestPush(authToken, state.endpoint as string), 'Test alert sent.')}
                  className="mt-2 min-h-[44px] px-4 rounded-xl border border-ink/15 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50"
                >
                  Send a test alert
                </button>
              </div>
            )}
            {state?.permission === 'denied' && (
              <p className="text-xs text-red-700">Alerts are blocked for this site. Allow notifications in your phone's site settings.</p>
            )}
          </>
        )}
        {message && <p className="text-xs text-ink-2">{message}</p>}
      </div>
    </section>
  );
};
