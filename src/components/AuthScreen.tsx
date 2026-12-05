import React, { useState } from 'react';
import { Lock, WifiOff } from 'lucide-react';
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
  isOnline,
  onAuthenticated,
}) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      if (!isOnline) {
        const hasLocal = await hasOfflineSnapshot();
        if (!hasLocal) {
          setError('Connect to the internet once to sign in and initialize offline storage on this device.');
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
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <img src="/icon.svg" alt="Jamal Frozen Food" className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">Jamal Frozen Food</h1>
            <p className="text-xs text-slate-500">Enter password to unlock POS</p>
          </div>
        </div>

        {!isOnline && (
          <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
            <span>Offline mode. Enter password to unlock local POS.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="owner-password" className="block text-sm font-medium text-slate-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="owner-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
                placeholder="Enter password"
                className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                required
              />
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {busy ? 'Signing In...' : 'Unlock'}
          </button>
        </form>
      </div>
    </div>
  );
};
