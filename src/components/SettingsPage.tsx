import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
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
import { useDwellExpand } from '../hooks/useDwellExpand.ts';
import { ExpandableDrawer } from './ExpandableDrawer.tsx';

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

const inputCls =
  'w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300/80 rounded-xl bg-[#F5F7FA] text-[#0B1220] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#0D6E6E]/15 focus:border-[#0D6E6E] transition-all';

const ExpandableBackupRow: React.FC<{
  record: BackupRecord;
  authToken: string | null;
}> = ({ record: r, authToken }) => {
  const { expanded, togglePin, bindHover } = useDwellExpand(1200);
  return (
    <div {...bindHover} className="hover:bg-slate-50/70 transition-colors">
      <div
        onClick={togglePin}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            togglePin();
          }
        }}
        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-[#0D6E6E]' : ''
            }`}
          />
          <div className="min-w-0">
            <div className="font-mono font-semibold text-[#0B1220] truncate">
              {r.backup_key}
            </div>
            <div className="text-[#526075] mt-0.5">
              {r.provider === 'backblaze_b2' ? 'Backblaze B2' : 'Local Archive'} ·{' '}
              {(r.size_bytes / 1024).toFixed(1)} KB · {formatDateTime(r.created_at)} ·{' '}
              <span
                className={
                  r.status === 'failed'
                    ? 'text-red-700 font-semibold'
                    : 'text-emerald-700 font-semibold'
                }
              >
                {r.status}
              </span>
            </div>
          </div>
        </div>
        {r.provider === 'local_archive' && r.status !== 'failed' && authToken && (
          <button
            type="button"
            onClick={async (e) => {
              e.stopPropagation();
              const resp = await fetch(
                `/api/backups/download/${encodeURIComponent(r.backup_key)}`,
                { headers: { Authorization: `Bearer ${authToken}` } }
              );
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
            className="px-2.5 py-1.5 rounded-lg border border-slate-900/[0.1] bg-white text-[#334155] hover:bg-slate-50 shrink-0 cursor-pointer"
          >
            Download
          </button>
        )}
      </div>

      <ExpandableDrawer expanded={expanded}>
        <div className="px-3.5 pb-3 text-[11px]">
          <div className="rounded-lg bg-[#F5F7FA] border border-slate-900/[0.05] p-2.5 space-y-1 text-[#526075]">
            <div>
              Encryption:{' '}
              <strong className="text-[#0B1220]">
                {r.encrypted ? 'AES-256-GCM Encrypted' : 'Unencrypted'}
              </strong>
              {r.verified_at ? ` · Verified ${formatDateTime(r.verified_at)}` : ''}
            </div>
            {r.checksum_sha256 && (
              <div className="font-mono break-all text-[10.5px]">
                SHA-256: {r.checksum_sha256}
              </div>
            )}
            {r.error_message && (
              <div className="text-red-700">Error: {r.error_message}</div>
            )}
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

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

  const handleVerifyOrRestoreFile = async (file: File, mode: 'verify' | 'restore') => {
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
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-12">
      {/* Frosted Header */}
      <div className="sticky top-[48px] md:top-0 z-20 bg-white/85 backdrop-blur-xl border-b border-slate-900/[0.07] py-3.5">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <h1 className="font-display text-lg font-bold text-[#0B1220]">Settings</h1>
          <p className="text-xs text-[#526075]">
            Business profile, receipt printing, owner security, sync, and encrypted backups
          </p>
        </div>
      </div>

      <div className="p-4 sm:p-6 max-w-4xl w-full mx-auto space-y-6">
        {/* Grouped Section 1: Business & Application */}
        <section className="space-y-2">
          <h2 className="px-1 text-[11px] font-semibold text-[#526075] uppercase tracking-wider">
            Business &amp; Receipt Preferences
          </h2>
          <form
            onSubmit={handleSaveBusinessApp}
            className="bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5 space-y-6"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-business-name" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                  Business Name
                </label>
                <input id="settings-business-name"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="settings-phone-number" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                  Phone Number
                </label>
                <input id="settings-phone-number"
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 0300-0000000"
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="settings-shop-address" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                  Shop Address
                </label>
                <input id="settings-shop-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Shown on printed customer receipts"
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="settings-receipt-footer-message" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                  Receipt Footer Message
                </label>
                <input id="settings-receipt-footer-message"
                  type="text"
                  value={receiptFooter}
                  onChange={(e) => setReceiptFooter(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="pt-5 border-t border-slate-100 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="settings-currency" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                    Currency
                  </label>
                  <input id="settings-currency"
                    type="text"
                    value="PKR"
                    disabled
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-200 rounded-xl bg-slate-100 text-[#526075]"
                  />
                </div>
                <div>
                  <label htmlFor="settings-default-items-view" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                    Default Items View
                  </label>
                  <select id="settings-default-items-view"
                    value={defaultDisplayMode}
                    onChange={(e) => setDefaultDisplayMode(e.target.value as 'row' | 'grid')}
                    className={inputCls}
                  >
                    <option value="grid">Grid View</option>
                    <option value="row">Row View</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="settings-default-low-stock-alert" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                    Default Low-Stock Alert
                  </label>
                  <input id="settings-default-low-stock-alert"
                    type="number"
                    min="0"
                    step="0.5"
                    value={defaultLowStock}
                    onChange={(e) => setDefaultLowStock(e.target.value)}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="settings-receipt-paper-size" className="block text-[13px] font-medium text-[#334155] mb-1.5">
                    Receipt Paper Size
                  </label>
                  <select id="settings-receipt-paper-size"
                    value={paperSize}
                    onChange={(e) => setPaperSize(e.target.value as '58mm' | '80mm' | 'a4')}
                    className={inputCls}
                  >
                    <option value="80mm">80mm Thermal</option>
                    <option value="58mm">58mm Thermal</option>
                    <option value="a4">A4 / Standard Paper</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowOversell}
                  onChange={(e) => setAllowOversell(e.target.checked)}
                  className="mt-0.5 w-5 h-5 rounded border-slate-300 text-[#0D6E6E] focus:ring-[#0D6E6E]"
                />
                <span className="text-xs text-[#526075] leading-relaxed">
                  <strong className="text-[#0B1220]">Allow selling when stock is insufficient</strong>{' '}
                  (Override). Disabled by default to prevent invalid negative inventory.
                </span>
              </label>
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
              <div className="text-xs text-emerald-700 font-medium">{saveMessage}</div>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 rounded-xl bg-[#0D6E6E] text-white text-sm font-semibold hover:bg-[#0A5A5A] disabled:opacity-50 active:scale-[0.985] transition-all shadow-[0_1px_4px_rgba(13,110,110,0.28)] cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </form>
        </section>

        {/* Grouped Section 2: Security & Active Sessions */}
        <section className="space-y-2">
          <div className="px-1 flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-[#0D6E6E]" />
            <h2 className="text-[11px] font-semibold text-[#526075] uppercase tracking-wider">
              Security &amp; Active Sessions
            </h2>
          </div>
          <div className="bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5 space-y-5">
            <form onSubmit={handlePasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label htmlFor="settings-current-password" className="block text-xs font-medium text-[#334155] mb-1.5">
                  Current Password
                </label>
                <input id="settings-current-password"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={inputCls}
                  required
                />
              </div>
              <div>
                <label htmlFor="settings-new-password" className="block text-xs font-medium text-[#334155] mb-1.5">
                  New Password (8+ chars)
                </label>
                <input id="settings-new-password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={8}
                  className={inputCls}
                  required
                />
              </div>
              <button
                type="submit"
                disabled={!isOnline}
                className="min-h-[40px] px-4 rounded-xl bg-[#0B1220] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-50 active:scale-[0.985] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Update Password</span>
              </button>
            </form>

            {secErr && <div className="text-xs text-red-700">{secErr}</div>}
            {secMsg && <div className="text-xs text-emerald-700">{secMsg}</div>}

            {sessions.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <h3 className="text-[11px] font-semibold text-[#526075] uppercase tracking-wider">
                  Active Owner Sessions
                </h3>
                <div className="divide-y divide-slate-100 border border-slate-900/[0.07] rounded-xl overflow-hidden">
                  {sessions.map((s) => (
                    <div key={s.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-[#0B1220]">
                          {s.device_label}
                          {s.is_current && (
                            <span className="ml-2 text-[#0D6E6E] font-medium">· This device</span>
                          )}
                        </div>
                        <div className="text-[#526075] mt-0.5">
                          Last active: {formatDateTime(s.last_seen_at)} · IP {s.ip_address || 'local'}
                        </div>
                      </div>
                      {!s.is_current && (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(s.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 flex items-center gap-1 cursor-pointer"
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
        </section>

        {/* Grouped Section 3: Infrastructure, Sync & Backblaze B2 Backups */}
        <section className="space-y-2">
          <div className="px-1 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#0D6E6E]" />
              <h2 className="text-[11px] font-semibold text-[#526075] uppercase tracking-wider">
                Sync &amp; Encrypted Backups
              </h2>
            </div>
            <button
              type="button"
              onClick={onManualSync}
              className="min-h-[36px] px-2 -mr-2 rounded-lg text-xs font-semibold text-[#0D6E6E] hover:bg-[#0D6E6E]/[0.06] flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Sync Now</span>
            </button>
          </div>

          <div className="bg-white border border-slate-900/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-[#F5F7FA] border border-slate-900/[0.05] rounded-xl p-3.5">
                <div className="text-[#526075]">Synchronization</div>
                <div className="mt-1 font-semibold text-[#0B1220]">
                  {syncStatus === 'offline'
                    ? 'Offline (IndexedDB active)'
                    : pendingSyncCount > 0
                      ? `${pendingSyncCount} pending upload`
                      : 'Synchronized'}
                </div>
                {lastSyncedAt && (
                  <div className="text-[#526075] mt-0.5">Last sync: {formatDateTime(lastSyncedAt)}</div>
                )}
              </div>

              <div className="bg-[#F5F7FA] border border-slate-900/[0.05] rounded-xl p-3.5">
                <div className="text-[#526075]">Central Database</div>
                <div className="mt-1 font-semibold text-[#0B1220]">
                  {b2Info
                    ? `${b2Info.dbStats.products} products · ${b2Info.dbStats.bills} bills`
                    : 'Offline snapshot active'}
                </div>
                <div className="text-[#526075] mt-0.5">
                  R2 Media: {b2Info?.r2Configured ? 'Configured' : 'Local uploads'}
                </div>
              </div>

              <div className="bg-[#F5F7FA] border border-slate-900/[0.05] rounded-xl p-3.5">
                <div className="text-[#526075]">Backblaze B2 Backups</div>
                <div className="mt-1 font-semibold text-[#0B1220]">
                  {b2Info?.b2Configured ? `Connected (${b2Info.b2BucketName})` : 'Credentials not set'}
                </div>
                <div className="text-[#526075] mt-0.5">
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
                    <span className="text-[#334155]">{c.details}</span>
                    <button
                      type="button"
                      onClick={() => onResolveConflict(c.id)}
                      className="px-2.5 py-1 rounded-lg bg-amber-700 text-white font-medium shrink-0 cursor-pointer"
                    >
                      Acknowledge
                    </button>
                  </div>
                ))}
              </div>
            )}

            {!b2Info?.b2Configured && isOnline && (
              <div className="rounded-xl border border-slate-900/[0.06] bg-[#F5F7FA] p-3.5 text-xs text-[#526075] leading-relaxed">
                <strong className="text-[#0B1220]">Cloud backup is not set up.</strong> Encrypted backups saved on this
                server are still available below. Setup steps for cloud backup are in the deployment guide.
              </div>
            )}

            {backupErr && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {backupErr}
              </div>
            )}
            {backupMsg && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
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
                  className="min-h-[40px] px-4 rounded-xl bg-[#0D6E6E] text-white text-xs font-semibold hover:bg-[#0A5A5A] disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <HardDriveUpload className="w-4 h-4" />
                  <span>Backup to Backblaze B2</span>
                </button>
              )}
              <button
                type="button"
                disabled={backupBusy || !isOnline}
                onClick={() => handleRunBackup('local')}
                className="min-h-[40px] px-4 rounded-xl border border-slate-900/[0.1] bg-white text-[#334155] text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Create Encrypted Archive</span>
              </button>

              <label className="min-h-[40px] px-3.5 rounded-xl border border-slate-900/[0.1] bg-white text-[#334155] text-xs font-medium hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer">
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

              <label className="min-h-[40px] px-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium hover:bg-amber-100 flex items-center gap-1.5 cursor-pointer">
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
              <div className="border border-slate-900/[0.07] rounded-xl overflow-hidden divide-y divide-slate-100">
                {b2Info.records.slice(0, 8).map((r) => (
                  <ExpandableBackupRow
                    key={r.id}
                    record={r}
                    authToken={authToken}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
