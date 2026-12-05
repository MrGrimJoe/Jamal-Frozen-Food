import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  HardDriveUpload,
  Lock,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import type {
  BackupRecord,
  BusinessSettings,
  SessionInfo,
  SyncConflict,
} from '../shared/types.ts';
import type { SyncStatus } from '../lib/syncEngine.ts';
import { formatDateTime } from '../lib/currency.ts';
import { saveOfflinePasswordVerifier } from '../lib/indexedDb.ts';

interface SettingsPageProps {
  settings: BusinessSettings;
  isOnline: boolean;
  authToken: string | null;
  syncStatus: SyncStatus;
  pendingSyncCount: number;
  lastSyncedAt: string | null;
  conflicts: SyncConflict[];
  onSaveSettings: (patch: Partial<BusinessSettings>) => Promise<void>;
  onManualSync: () => Promise<void>;
  onResolveConflict: (id: string) => Promise<void>;
  onAfterRestore: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  isOnline,
  authToken,
  syncStatus,
  pendingSyncCount,
  lastSyncedAt,
  conflicts,
  onSaveSettings,
  onManualSync,
  onResolveConflict,
  onAfterRestore,
}) => {
  const [businessName, setBusinessName] = useState(settings.business_name);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [receiptFooter, setReceiptFooter] = useState(settings.receipt_footer);
  const [paperSize, setPaperSize] = useState(settings.receipt_paper_size);
  const [defaultDisplayMode, setDefaultDisplayMode] = useState(settings.default_display_mode);
  const [defaultLowStock, setDefaultLowStock] = useState(String(settings.default_low_stock_threshold));
  const [allowOversell, setAllowOversell] = useState(settings.allow_oversell === 1);

  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Security state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [secMsg, setSecMsg] = useState<string | null>(null);
  const [secErr, setSecErr] = useState<string | null>(null);

  // Infrastructure & Backups state
  const [b2Info, setB2Info] = useState<{
    b2Configured: boolean;
    b2BucketName: string | null;
    b2RetentionDays: number;
    r2Configured: boolean;
    records: BackupRecord[];
    dbStats: { products: number; bills: number; movements: number };
  } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);

  const loadInfrastructureData = async () => {
    if (!isOnline || !authToken) return;
    try {
      const [sessResp, bkResp] = await Promise.all([
        fetch('/api/auth/sessions', { headers: { Authorization: `Bearer ${authToken}` } }),
        fetch('/api/backups', { headers: { Authorization: `Bearer ${authToken}` } }),
      ]);
      if (sessResp.ok) {
        const s = (await sessResp.json()) as { sessions: SessionInfo[] };
        setSessions(s.sessions);
      }
      if (bkResp.ok) {
        setB2Info(await bkResp.json());
      }
    } catch {
      // Offline or unreachable
    }
  };

  useEffect(() => {
    loadInfrastructureData();
  }, [isOnline, authToken]);

  const handleSaveBusinessApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    try {
      await onSaveSettings({
        business_name: businessName.trim() || 'Jamal Frozen Food',
        address: address.trim(),
        phone: phone.trim(),
        receipt_footer: receiptFooter.trim(),
        receipt_paper_size: paperSize,
        default_display_mode: defaultDisplayMode,
        default_low_stock_threshold: Math.max(0, Number(defaultLowStock || 5)),
        allow_oversell: allowOversell ? 1 : 0,
      });
      setSaveMessage('Settings saved.');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecErr(null);
    setSecMsg(null);
    if (!isOnline || !authToken) {
      setSecErr('Password changes require an active server connection.');
      return;
    }
    try {
      const resp = await fetch('/api/auth/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Password update failed.');
      await saveOfflinePasswordVerifier(newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setSecMsg('Owner password updated and other sessions revoked.');
      loadInfrastructureData();
    } catch (err) {
      setSecErr(err instanceof Error ? err.message : 'Unable to update password.');
    }
  };

  const handleRevokeSession = async (id: string) => {
    if (!authToken) return;
    await fetch(`/api/auth/sessions/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    loadInfrastructureData();
  };

  const handleRunBackup = async (target: 'auto' | 'b2' | 'local') => {
    if (!isOnline || !authToken) {
      setBackupErr('Backups require an active server connection.');
      return;
    }
    setBackupBusy(true);
    setBackupErr(null);
    setBackupMsg(null);
    try {
      const resp = await fetch('/api/backups/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ target }),
      });
      const data = (await resp.json()) as { record?: BackupRecord; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Backup failed.');
      setBackupMsg(
        `Encrypted backup verified (${data.record?.provider === 'backblaze_b2' ? 'Backblaze B2' : 'Local Archive'}): ${data.record?.backup_key}`
      );
      await loadInfrastructureData();
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleVerifyOrRestoreFile = async (
    file: File,
    mode: 'verify' | 'restore'
  ) => {
    if (!isOnline || !authToken) return;
    setBackupBusy(true);
    setBackupErr(null);
    setBackupMsg(null);
    try {
      const archiveJson = await file.text();
      const resp = await fetch(`/api/backups/${mode}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ archiveJson }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `${mode} failed.`);
      if (mode === 'verify') {
        setBackupMsg(
          `Archive verified cleanly (SHA-256 ${String(data.checksumSha256).slice(0, 12)}…) · Products: ${data.counts.products}, Bills: ${data.counts.bills}`
        );
      } else {
        await onAfterRestore();
        setBackupMsg('Database restored and verified from encrypted archive.');
      }
      await loadInfrastructureData();
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : `${mode} failed.`);
    } finally {
      setBackupBusy(false);
    }
  };

  const unresolvedConflicts = conflicts.filter((c) => !c.resolved);

  return (
    <div className="flex-1 p-4 sm:p-6 pb-24 md:pb-10 max-w-4xl w-full mx-auto space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Settings</h1>
        <p className="text-xs text-slate-500">
          Business details, receipt preferences, owner security, synchronization, and backups
        </p>
      </div>

      {/* Business & Application Settings */}
      <form
        onSubmit={handleSaveBusinessApp}
        className="bg-white border border-slate-200 rounded-2xl p-5 space-y-6"
      >
        <section className="space-y-4">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            Business Details
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Business Name
              </label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 0300-0000000"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Shop Address
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shown on printed customer receipts"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Receipt Footer Message
              </label>
              <input
                type="text"
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </section>

        <section className="space-y-4 pt-5 border-t border-slate-200">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            Application & Receipt Preferences
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Currency</label>
              <input
                type="text"
                value="PKR"
                disabled
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg bg-slate-100 text-slate-600"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Default Items View
              </label>
              <select
                value={defaultDisplayMode}
                onChange={(e) => setDefaultDisplayMode(e.target.value as 'row' | 'grid')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="grid">Grid View</option>
                <option value="row">Row View</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Default Low-Stock Alert
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={defaultLowStock}
                onChange={(e) => setDefaultLowStock(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Receipt Paper Size
              </label>
              <select
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as '58mm' | '80mm' | 'a4')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="80mm">80mm Thermal</option>
                <option value="58mm">58mm Thermal</option>
                <option value="a4">A4 / Standard Paper</option>
              </select>
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowOversell}
              onChange={(e) => setAllowOversell(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span className="text-xs text-slate-600">
              <strong className="text-slate-900">Allow selling when stock is insufficient</strong>{' '}
              (Override). Disabled by default to prevent invalid negative inventory.
            </span>
          </label>
        </section>

        <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
          <div className="text-xs text-emerald-700 font-medium">{saveMessage}</div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] px-5 rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Business & App Settings'}
          </button>
        </div>
      </form>

      {/* Security & Active Sessions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-teal-700" />
          <h2 className="text-sm font-bold text-slate-900">Security & Sessions</h2>
        </div>

        <form onSubmit={handlePasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Current Password
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              New Password (8+ chars)
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={8}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              required
            />
          </div>
          <button
            type="submit"
            disabled={!isOnline}
            className="min-h-[40px] px-4 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Update Password</span>
          </button>
        </form>

        {secErr && <div className="text-xs text-red-700">{secErr}</div>}
        {secMsg && <div className="text-xs text-emerald-700">{secMsg}</div>}

        {sessions.length > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Active Owner Sessions
            </h3>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {sessions.map((s) => (
                <div key={s.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {s.device_label}
                      {s.is_current && (
                        <span className="ml-2 text-teal-700 font-medium">· This device</span>
                      )}
                    </div>
                    <div className="text-slate-500">
                      Last active: {formatDateTime(s.last_seen_at)} · IP {s.ip_address || 'local'}
                    </div>
                  </div>
                  {!s.is_current && (
                    <button
                      type="button"
                      onClick={() => handleRevokeSession(s.id)}
                      className="px-2.5 py-1.5 rounded-md border border-red-200 text-red-700 hover:bg-red-50 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Revoke</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Infrastructure, Sync & Backblaze B2 Backups */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">Infrastructure & Backups</h2>
          </div>
          <button
            type="button"
            onClick={onManualSync}
            className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync Now</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">Synchronization</div>
            <div className="mt-1 font-semibold text-slate-900">
              {syncStatus === 'offline'
                ? 'Offline (IndexedDB active)'
                : pendingSyncCount > 0
                  ? `${pendingSyncCount} pending upload`
                  : 'Synchronized'}
            </div>
            {lastSyncedAt && (
              <div className="text-slate-500 mt-0.5">Last sync: {formatDateTime(lastSyncedAt)}</div>
            )}
          </div>

          <div className="border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">Central Database</div>
            <div className="mt-1 font-semibold text-slate-900">
              {b2Info
                ? `${b2Info.dbStats.products} products · ${b2Info.dbStats.bills} bills`
                : 'Offline snapshot active'}
            </div>
            <div className="text-slate-500 mt-0.5">
              R2 Media: {b2Info?.r2Configured ? 'Configured' : 'Local uploads'}
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">Backblaze B2 Backups</div>
            <div className="mt-1 font-semibold text-slate-900">
              {b2Info?.b2Configured ? `Connected (${b2Info.b2BucketName})` : 'Credentials not set'}
            </div>
            <div className="text-slate-500 mt-0.5">
              Retention: {b2Info?.b2RetentionDays ?? 30} days · AES-256-GCM
            </div>
          </div>
        </div>

        {unresolvedConflicts.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700" />
              <span>Multi-Device Stock Discrepancies Detected</span>
            </div>
            {unresolvedConflicts.map((c) => (
              <div
                key={c.id}
                className="bg-white border border-amber-200 rounded-lg p-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <span className="text-slate-700">{c.details}</span>
                <button
                  type="button"
                  onClick={() => onResolveConflict(c.id)}
                  className="px-2.5 py-1 rounded bg-amber-700 text-white font-medium shrink-0 cursor-pointer"
                >
                  Acknowledge
                </button>
              </div>
            ))}
          </div>
        )}

        {!b2Info?.b2Configured && isOnline && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
            <strong>Backblaze B2 Setup:</strong> Set{' '}
            <code className="font-mono">B2_KEY_ID</code>,{' '}
            <code className="font-mono">B2_APPLICATION_KEY</code>,{' '}
            <code className="font-mono">B2_BUCKET_ID</code>, and{' '}
            <code className="font-mono">B2_BUCKET_NAME</code> in server environment secrets to
            enable automated daily encrypted uploads to Backblaze B2. You can still generate,
            download, verify, and restore encrypted <code className="font-mono">.jffbackup</code>{' '}
            archives locally below.
          </div>
        )}

        {backupErr && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {backupErr}
          </div>
        )}
        {backupMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{backupMsg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {b2Info?.b2Configured && (
            <button
              type="button"
              disabled={backupBusy || !isOnline}
              onClick={() => handleRunBackup('b2')}
              className="min-h-[40px] px-4 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <HardDriveUpload className="w-4 h-4" />
              <span>Backup to Backblaze B2</span>
            </button>
          )}
          <button
            type="button"
            disabled={backupBusy || !isOnline}
            onClick={() => handleRunBackup('local')}
            className="min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Create Encrypted Archive</span>
          </button>

          <label className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer">
            <span>Verify Archive</span>
            <input
              type="file"
              accept=".jffbackup,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleVerifyOrRestoreFile(f, 'verify');
                e.target.value = '';
              }}
            />
          </label>

          <label className="min-h-[40px] px-3.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium hover:bg-amber-100 flex items-center gap-1.5 cursor-pointer">
            <span>Restore from Archive</span>
            <input
              type="file"
              accept=".jffbackup,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleVerifyOrRestoreFile(f, 'restore');
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {b2Info && b2Info.records.length > 0 && (
          <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            {b2Info.records.slice(0, 8).map((r) => (
              <div key={r.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-slate-900 truncate">{r.backup_key}</div>
                  <div className="text-slate-500">
                    {r.provider === 'backblaze_b2' ? 'Backblaze B2' : 'Local Archive'} ·{' '}
                    {(r.size_bytes / 1024).toFixed(1)} KB · {formatDateTime(r.created_at)} ·{' '}
                    <span className={r.status === 'failed' ? 'text-red-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                      {r.status}
                    </span>
                  </div>
                </div>
                {r.provider === 'local_archive' && r.status !== 'failed' && authToken && (
                  <button
                    type="button"
                    onClick={async () => {
                      const resp = await fetch(`/api/backups/download/${encodeURIComponent(r.backup_key)}`, {
                        headers: { Authorization: `Bearer ${authToken}` },
                      });
                      if (!resp.ok) return;
                      const blob = await resp.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = r.backup_key;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
                  >
                    Download
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
