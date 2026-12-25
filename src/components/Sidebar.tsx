import React from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Lock,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  Settings,
  WifiOff,
  Users,
} from 'lucide-react';
import type { SyncStatus } from '../lib/syncEngine.ts';
import { formatPkr } from '../lib/currency.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export type AppSection = 'items' | 'billing' | 'analytics' | 'chachoo' | 'settings';

interface SidebarProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  cartCount: number;
  cartTotalPaisa: number;
  syncStatus: SyncStatus;
  pendingCount: number;
  conflictCount: number;
  onManualSync: () => void;
  onOpenConflicts: () => void;
  onSignOut: () => void;
}

function syncLabelFor(status: SyncStatus, pendingCount: number): string {
  if (status === 'syncing') return 'Syncing…';
  if (status === 'offline') return pendingCount > 0 ? `Offline · ${pendingCount}` : 'Offline';
  if (status === 'pending') return `Pending (${pendingCount})`;
  if (status === 'error') return `Sync error (${pendingCount})`;
  return 'Synced';
}

// Defined at module level. Declaring this inside the navigation component created a new component type on every
// render, which remounted the icon each time and restarted the spinner mid-turn.
const SyncIcon: React.FC<{ status: SyncStatus }> = ({ status }) => {
  if (status === 'syncing') return <RefreshCw className="w-4 h-4 animate-spin text-brand-ink shrink-0" />;
  if (status === 'offline') return <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />;
  if (status === 'error') return <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />;
  if (status === 'pending') return <RefreshCw className="w-4 h-4 text-amber-600 shrink-0" />;
  return <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />;
};

const SELECTED_SURFACE = 'bg-surface text-ink shadow-[0_1px_2px_rgba(11,18,32,0.06),0_0_0_1px_rgba(11,18,32,0.05)]';
const IDLE_SURFACE = 'text-ink-3 hover:bg-ink/[0.05] hover:text-ink';

/**
 * Every desktop row is built the same way: a fixed 40 px icon slot, then a label that fades. The icon never moves
 * while the rail opens and closes, and the same column lines up the logo, the rows and the footer.
 */
const IconSlot: React.FC<{ children: React.ReactNode; badge?: number }> = ({ children, badge }) => (
  <span className="relative w-10 h-10 flex items-center justify-center shrink-0">
    {children}
    {badge !== undefined && badge > 0 && (
      <span
        aria-hidden="true"
        className="absolute top-1 right-1 min-w-[15px] h-[15px] px-[3px] rounded-full bg-brand text-white text-[9px] font-semibold tabular-nums flex items-center justify-center"
      >
        {badge > 99 ? '99+' : badge}
      </span>
    )}
  </span>
);

export const AppNavigation: React.FC<SidebarProps> = ({
  activeSection,
  onNavigate,
  collapsed,
  onToggleCollapse,
  cartCount,
  cartTotalPaisa,
  syncStatus,
  pendingCount,
  conflictCount,
  onManualSync,
  onOpenConflicts,
  onSignOut,
}) => {
  const syncLabel = syncLabelFor(syncStatus, pendingCount);
  const conflictLabel = `${conflictCount} stock ${conflictCount === 1 ? 'conflict' : 'conflicts'}`;

  // Labels fade out at once when the rail closes, and wait a beat to fade in when it opens, so text never shows
  // squeezed into a half-open rail.
  const labelFade = `transition-opacity duration-150 ${collapsed ? 'opacity-0' : 'opacity-100 delay-100'}`;

  const navItems: Array<{ id: AppSection; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'items', label: 'Items', icon: <Package className="w-[18px] h-[18px]" /> },
    {
      id: 'billing',
      label: 'Billing',
      icon: <Receipt className="w-[18px] h-[18px]" />,
      badge: cartCount > 0 ? cartCount : undefined,
    },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-[18px] h-[18px]" /> },
    { id: 'chachoo', label: 'Chachoo', icon: <Users className="w-[18px] h-[18px]" /> },
  ];

  const rowBase =
    'relative w-full h-10 rounded-xl flex items-center overflow-hidden text-[13.5px] font-medium cursor-pointer whitespace-nowrap transition-[background-color,color,box-shadow,transform] active:scale-[0.98]';

  return (
    <>
      {/* Desktop sidebar. Sticky and exactly one screen tall, so the sync, settings and lock rows never scroll away. */}
      <aside
        className={`no-print hidden md:flex flex-col sticky top-0 h-screen overflow-x-hidden overflow-y-auto bg-rail border-r border-ink/[0.08] shrink-0 transition-[width] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? 'w-[65px]' : 'w-[232px]'
        }`}
      >
        <div className="h-14 px-3 flex items-center shrink-0">
          <span className="w-10 h-10 flex items-center justify-center shrink-0">
            <span className="w-7 h-7 rounded-lg bg-brand text-amber-300 flex items-center justify-center shadow-xs">
              <img src="/icon.svg" alt="Jamal Frozen Food" className="w-4 h-4" />
            </span>
          </span>
          <span className={`ml-0.5 flex-1 min-w-0 font-display font-bold text-[14px] text-ink truncate ${labelFade}`}>
            Jamal Frozen Food
          </span>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            aria-expanded={!collapsed}
            inert={collapsed}
            className={`w-8 h-8 mr-0.5 flex items-center justify-center rounded-lg text-ink-3 hover:bg-ink/[0.06] hover:text-ink shrink-0 cursor-pointer transition-[opacity,background-color,color] ${
              collapsed ? 'opacity-0' : 'opacity-100 delay-100'
            }`}
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* The expand button lives in its own row that opens and closes with the rail. */}
        <div
          inert={!collapsed}
          className={`grid shrink-0 transition-[grid-template-rows,opacity] duration-200 ${
            collapsed ? 'grid-rows-[1fr] opacity-100 delay-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="overflow-hidden px-3">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              aria-expanded={!collapsed}
              title="Expand sidebar"
              className="w-10 h-9 mb-1 flex items-center justify-center rounded-xl text-ink-3 hover:bg-ink/[0.06] hover:text-ink cursor-pointer transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        </div>

        <nav aria-label="Primary" className="flex-1 px-3 py-2 space-y-1">
          {navItems.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                title={collapsed ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                className={`${rowBase} ${active ? `${SELECTED_SURFACE} font-semibold` : IDLE_SURFACE}`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-brand origin-center transition-transform duration-200 ${
                    active ? 'scale-y-100' : 'scale-y-0'
                  }`}
                />
                <IconSlot badge={collapsed ? item.badge : undefined}>
                  <span className={`transition-colors ${active ? 'text-brand-ink' : ''}`}>{item.icon}</span>
                </IconSlot>
                <span className={`flex-1 min-w-0 text-left truncate ${labelFade}`}>{item.label}</span>
                {item.badge !== undefined && (
                  <span className={`mr-2.5 flex items-center gap-1.5 shrink-0 ${labelFade}`}>
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-ink text-[10px] font-semibold flex items-center justify-center tabular-nums">
                      {item.badge}
                    </span>
                    <span className="text-[11px] font-semibold text-ink-2 tabular-nums">{formatPkr(cartTotalPaisa)}</span>
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-3 py-2.5 space-y-1 border-t border-ink/[0.07] shrink-0">
          {conflictCount > 0 && (
            <button
              type="button"
              onClick={onOpenConflicts}
              title={collapsed ? conflictLabel : undefined}
              aria-label={conflictLabel}
              className={`${rowBase} h-9 bg-amber-100/80 border border-amber-300/70 text-amber-900 text-xs hover:bg-amber-100`}
            >
              <span className="relative w-[38px] h-full flex items-center justify-center shrink-0">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
              </span>
              <span className={`flex-1 min-w-0 text-left truncate ${labelFade}`}>{conflictLabel}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onManualSync}
            title={syncLabel}
            aria-label={`Sync now. Status: ${syncLabel}`}
            className={`${rowBase} h-9 text-xs ${IDLE_SURFACE}`}
          >
            <span className="w-10 h-full flex items-center justify-center shrink-0">
              <SyncIcon status={syncStatus} />
            </span>
            <span className={`flex-1 min-w-0 text-left truncate ${labelFade}`}>{syncLabel}</span>
          </button>

          {!collapsed && <PWAInstallButton />}

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            title={collapsed ? 'Settings' : undefined}
            aria-current={activeSection === 'settings' ? 'page' : undefined}
            className={`${rowBase} ${activeSection === 'settings' ? SELECTED_SURFACE : IDLE_SURFACE}`}
          >
            <IconSlot>
              <Settings
                className={`w-4 h-4 transition-colors ${activeSection === 'settings' ? 'text-brand-ink' : ''}`}
              />
            </IconSlot>
            <span className={`flex-1 min-w-0 text-left truncate ${labelFade}`}>Settings</span>
          </button>

          {/* Locking used to disappear when the rail was collapsed. It now has its own row in both states. */}
          <button
            type="button"
            onClick={onSignOut}
            title="Lock POS"
            aria-label="Lock POS"
            className={`${rowBase} ${IDLE_SURFACE}`}
          >
            <IconSlot>
              <Lock className="w-4 h-4" />
            </IconSlot>
            <span className={`flex-1 min-w-0 text-left truncate ${labelFade}`}>Lock POS</span>
          </button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="no-print md:hidden sticky top-0 z-30 h-[48px] bg-surface border-b border-ink/[0.08] px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-brand flex items-center justify-center shrink-0">
            <img src="/icon.svg" alt="Jamal Frozen Food" className="w-3.5 h-3.5" />
          </div>
          <span className="font-display font-bold text-[14px] text-ink truncate">
            Jamal Frozen Food
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {conflictCount > 0 && (
            <button
              type="button"
              onClick={onOpenConflicts}
              aria-label="Stock conflicts"
              className="min-w-[34px] min-h-[34px] px-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-center gap-1 text-xs font-medium active:scale-[0.97] transition-transform"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{conflictCount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onManualSync}
            aria-label={syncLabel}
            className="min-h-[34px] px-2.5 rounded-lg bg-slate-100/90 flex items-center gap-1.5 text-[11px] font-medium text-ink-2 active:scale-[0.97] transition-transform"
          >
            <SyncIcon status={syncStatus} />
            <span className="max-w-[82px] truncate">{syncLabel}</span>
          </button>
          <PWAInstallButton compact />
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Primary navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface border-t border-ink/[0.08] grid grid-cols-5 h-16 pb-safe"
      >
        {[
          { id: 'items' as const, label: 'Items', icon: Package },
          { id: 'billing' as const, label: 'Billing', icon: Receipt, count: cartCount },
          { id: 'analytics' as const, label: 'Analytics', icon: BarChart3 },
          { id: 'chachoo' as const, label: 'Chachoo', icon: Users },
          { id: 'settings' as const, label: 'Settings', icon: Settings },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onNavigate(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium transition-colors active:scale-[0.96] ${
                active ? 'text-brand-ink' : 'text-ink-3'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5 transition-[stroke-width]" strokeWidth={active ? 2.25 : 1.75} />
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-amber-500 text-ink text-[10px] tabular-nums font-semibold flex items-center justify-center">
                    {tab.count}
                  </span>
                )}
              </div>
              <span className="mt-0.5">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
};
