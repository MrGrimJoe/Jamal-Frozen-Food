import React, { useState } from 'react';
import { ArrowRight, Lock, WifiOff } from 'lucide-react';
import { hasOfflineSnapshot, saveOfflinePasswordVerifier, verifyOfflinePassword } from '../lib/indexedDb.ts';

interface AuthScreenProps {
  initialized: boolean;
  envPasswordActive: boolean;
  isOnline: boolean;
  onAuthenticated: (token: string | null, offlineMode: boolean) => void;
}

function getDefaultDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android POS';
  if (/Windows/i.test(ua)) return 'Windows Counter PC';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Device';
  return 'Owner Browser';
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialized,
  envPasswordActive,
  isOnline,
  onAuthenticated,
}) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // A new database has no owner yet: the first person to open the app chooses the password.
  const isSetup = !initialized && !envPasswordActive;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!password) {
      setError(isSetup ? 'Choose a password to continue.' : 'Enter your password to continue.');
      return;
    }

    if (isSetup) {
      if (!isOnline) {
        setError('Connect to the server to finish setup.');
        return;
      }
      if (password.length < 8) {
        setError('Use at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('The two passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      if (isSetup) {
        const resp = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password, deviceLabel: getDefaultDeviceLabel() }),
        });
        const data = (await resp.json()) as { token?: string; error?: string };
        if (!resp.ok || !data.token) {
          throw new Error(data.error || 'Setup failed.');
        }
        await saveOfflinePasswordVerifier(password);
        onAuthenticated(data.token, false);
        return;
      }

      if (!isOnline) {
        const hasLocal = await hasOfflineSnapshot();
        if (!hasLocal) {
          setError('Connect once to initialize offline storage on this device.');
          return;
        }
        const ok = await verifyOfflinePassword(password);
        if (!ok) {
          setError('Incorrect offline password.');
          return;
        }
        onAuthenticated(null, true);
        return;
      }

      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, deviceLabel: getDefaultDeviceLabel() }),
      });
      const data = (await resp.json()) as { token?: string; error?: string };
      if (!resp.ok || !data.token) {
        throw new Error(data.error || 'Incorrect password.');
      }
      await saveOfflinePasswordVerifier(password);
      onAuthenticated(data.token, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-[360px]">
        <div className="flex flex-col items-center text-center mb-7">
          <img src="/icon.svg" alt="" className="w-14 h-14 rounded-2xl shadow-xs mb-4" />
          <h1 className="font-display text-2xl font-bold text-ink tracking-tight">
            Jamal Frozen Food
          </h1>
          <p className="mt-1 text-[13px] text-ink-3">
            {isSetup ? 'Create the owner password to get started' : 'Point of sale and inventory'}
          </p>
        </div>

        <div className="bg-surface rounded-2xl p-6 shadow-[0_1px_3px_rgba(11,18,32,0.05),0_12px_32px_-12px_rgba(11,18,32,0.08)] border border-ink/[0.07]">
          {!isOnline && (
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2 text-xs text-amber-900">
              <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span>{isSetup ? 'Offline. Connect to the server to finish setup.' : 'Offline mode. Unlocking from this device.'}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="owner-password"
                className="block text-[13px] font-medium text-ink-2 mb-1.5"
              >
                {isSetup ? 'New password' : 'Password'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="owner-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  autoFocus
                  placeholder={isSetup ? 'At least 8 characters' : 'Enter password'}
                  className="w-full min-h-[44px] pl-10 pr-3.5 text-[15px] rounded-xl border border-slate-300/90 bg-slate-50/50 text-ink placeholder:text-slate-400 focus:bg-surface focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink transition-all"
                  required
                />
              </div>
            </div>

            {isSetup && (
              <div>
                <label htmlFor="owner-password-confirm" className="block text-[13px] font-medium text-ink-2 mb-1.5">
                  Confirm password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="owner-password-confirm"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    className="w-full min-h-[44px] pl-10 pr-3.5 text-[15px] rounded-xl border border-slate-300/90 bg-slate-50/50 text-ink focus:bg-surface focus:outline-none focus:ring-3 focus:ring-brand-ink/15 focus:border-brand-ink transition-all"
                    required
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200/80 px-3 py-2 text-xs font-medium text-red-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-strong active:scale-[0.985] disabled:opacity-60 transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
            >
              <span>{busy ? (isSetup ? 'Creating…' : 'Unlocking…') : isSetup ? 'Create password' : 'Unlock'}</span>
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
