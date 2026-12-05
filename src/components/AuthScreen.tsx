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
      setError('Enter your password to continue.');
      return;
    }

    setBusy(true);
    try {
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
    <div className="min-h-screen bg-[#F5F7FA] flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-[360px]">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-14 h-14 rounded-2xl bg-[#0D6E6E] shadow-[0_8px_20px_-6px_rgba(13,110,110,0.45)] flex items-center justify-center mb-4">
            <img src="/icon.svg" alt="Jamal Frozen Food" className="w-9 h-9" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#0B1220] tracking-tight">
            Jamal Frozen Food
          </h1>
          <p className="mt-1 text-[13px] text-[#526075]">
            Point of Sale &amp; Inventory
          </p>
        </div>

        <div className="bg-white/95 backdrop-blur-md rounded-2xl p-6 shadow-[0_1px_3px_rgba(11,18,32,0.05),0_12px_32px_-12px_rgba(11,18,32,0.08)] border border-slate-900/[0.07]">
          {!isOnline && (
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2 text-xs text-amber-900">
              <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span>Offline mode · Local vault unlock</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="owner-password"
                className="block text-[13px] font-medium text-[#334155] mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="owner-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  placeholder="Enter password"
                  className="w-full min-h-[44px] pl-10 pr-3.5 text-[15px] rounded-xl border border-slate-300/90 bg-slate-50/50 text-[#0B1220] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E] transition-all"
                  required
                />
              </div>
            </div>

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
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] active:scale-[0.985] disabled:opacity-60 transition-all flex items-center justify-center gap-2 shadow-[0_2px_8px_-2px_rgba(13,110,110,0.45)] cursor-pointer"
            >
              <span>{busy ? 'Unlocking...' : 'Unlock'}</span>
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
