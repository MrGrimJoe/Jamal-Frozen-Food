import React from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  LogOut,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import type { SyncStatus } from '../lib/syncEngine.ts';
import { formatPkr } from '../lib/currency.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export type AppSection = 'items' | 'billing' | 'analytics' | 'settings';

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
  const syncLabel = (() => {
    if (syncStatus === 'syncing') return 'Syncing...';
    if (syncStatus === 'offline') return pendingCount > 0 ? `Offline · ${pendingCount}` : 'Offline';
    if (syncStatus === 'pending') return `Pending (${pendingCount})`;
    if (syncStatus === 'error') return `Sync Error (${pendingCount})`;
    return 'Synced';
  })();

  const SyncIcon = () => {
    if (syncStatus === 'syncing') return <RefreshCw className="w-4 h-4 animate-spin text-brand-ink shrink-0" />;
    if (syncStatus === 'offline') return <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />;
    if (syncStatus === 'error') return <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />;
    if (syncStatus === 'pending') return <RefreshCw className="w-4 h-4 text-amber-600 shrink-0" />;
    return <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />;
  };

  const navItems: Array<{ id: AppSection; label: string; icon: React.ReactNode; meta?: string }> = [
    { id: 'items', label: 'Items', icon: <Package className="w-[18px] h-[18px] shrink-0" /> },
    {
      id: 'billing',
      label: 'Billing',
      icon: <Receipt className="w-[18px] h-[18px] shrink-0" />,
      meta: cartCount > 0 ? `${cartCount}` : undefined,
    },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-[18px] h-[18px] shrink-0" /> },
  ];

  return (
    <>
      {/* Desktop sidebar: navigation on top, live sync state and appearance at the bottom */}
      <aside
        className={`no-print hidden md:flex flex-col bg-rail border-r border-ink/[0.08] shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-[68px]' : 'w-[232px]'
        }`}
      >
        <div className="h-14 px-3 flex items-center justify-between gap-2">
          {!collapsed ? (
            <div className="flex items-center gap-2.5 min-w-0 pl-1">
              <div className="w-7 h-7 rounded-lg bg-brand flex items-center justify-center shadow-xs shrink-0">
                <img src="/icon.svg" alt="Jamal Frozen Food" className="w-4 h-4" />
              </div>
              <span className="font-display font-bold text-[14px] text-ink truncate">
                Jamal Frozen Food
              </span>
            </div>
          ) : (
            <div className="w-7 h-7 rounded-lg bg-brand flex items-center justify-center shadow-xs mx-auto">
              <img src="/icon.svg" alt="Jamal Frozen Food" className="w-4 h-4" />
            </div>
          )}
          {!collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              className="w-7 h-7 flex items-center justify-center rounded-lg text-ink-3 hover:bg-ink/[0.06] hover:text-ink shrink-0 cursor-pointer transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {collapsed && (
          <div className="px-2 pb-2 flex justify-center">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-3 hover:bg-ink/[0.06] hover:text-ink cursor-pointer transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav className="flex-1 px-2.5 py-2 space-y-1">
          {navItems.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full min-h-[40px] px-2.5 rounded-xl flex items-center gap-2.5 text-[13.5px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'relative bg-surface text-ink font-semibold shadow-[0_1px_2px_rgba(11,18,32,0.06),0_0_0_1px_rgba(11,18,32,0.05)] before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-[3px] before:rounded-full before:bg-brand-ink'
                    : 'text-ink-3 hover:bg-ink/[0.05] hover:text-ink'
                }`}
              >
                <span className={active ? 'text-brand-ink' : ''}>{item.icon}</span>
                {!collapsed && (
                  <div className="flex items-center justify-between flex-1 min-w-0">
                    <span>{item.label}</span>
                    {item.meta && (
                      <span className="ml-2 flex items-center gap-1.5">
                        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-brand text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                          {item.meta}
                        </span>
                        <span className="text-[11px] font-semibold text-ink-2 tabular-nums">{formatPkr(cartTotalPaisa)}</span>
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 space-y-1 border-t border-ink/[0.07]">
          {conflictCount > 0 && (
            <button
              type="button"
              onClick={onOpenConflicts}
              className="w-full min-h-[36px] px-2.5 rounded-xl bg-amber-100/80 border border-amber-300/70 text-amber-900 flex items-center gap-2 text-xs font-medium hover:bg-amber-100 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              {!collapsed && <span className="truncate">{conflictCount} Stock Conflict(s)</span>}
            </button>
          )}

          <button
            type="button"
            onClick={onManualSync}
            title={syncLabel}
            className="w-full min-h-[36px] px-2.5 rounded-xl text-xs font-medium text-ink-3 hover:bg-ink/[0.05] hover:text-ink flex items-center gap-2.5 transition-colors cursor-pointer"
          >
            <SyncIcon />
            {!collapsed && <span className="truncate">{syncLabel}</span>}
          </button>

          {!collapsed && <PWAInstallButton />}

          <div className="flex items-center gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              title="Settings"
              className={`flex-1 min-h-[38px] px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] font-medium transition-all cursor-pointer ${
                activeSection === 'settings'
                  ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(11,18,32,0.06),0_0_0_1px_rgba(11,18,32,0.05)]'
                  : 'text-ink-3 hover:bg-ink/[0.05] hover:text-ink'
              }`}
            >
              <Settings className={`w-4 h-4 shrink-0 ${activeSection === 'settings' ? 'text-brand-ink' : ''}`} />
              {!collapsed && <span>Settings</span>}
            </button>
            {!collapsed && (
              <button
                type="button"
                onClick={onSignOut}
                title="Lock POS"
                aria-label="Lock POS"
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-ink-3 hover:bg-ink/[0.05] hover:text-ink cursor-pointer transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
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
              className="min-w-[34px] min-h-[34px] px-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-center gap-1 text-xs font-medium"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{conflictCount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onManualSync}
            aria-label={syncLabel}
            className="min-h-[34px] px-2.5 rounded-lg bg-slate-100/90 flex items-center gap-1.5 text-[11px] font-medium text-ink-2"
          >
            <SyncIcon />
            <span className="max-w-[82px] truncate">{syncLabel}</span>
          </button>
          <PWAInstallButton compact />
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Primary navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface border-t border-ink/[0.08] grid grid-cols-4 h-16 pb-safe"
      >
        {[
          { id: 'items' as const, label: 'Items', icon: Package },
          { id: 'billing' as const, label: 'Billing', icon: Receipt, count: cartCount },
          { id: 'analytics' as const, label: 'Analytics', icon: BarChart3 },
          { id: 'settings' as const, label: 'Settings', icon: Settings },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onNavigate(tab.id)}
              className={`relative flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium transition-colors ${
                active ? 'text-brand-ink' : 'text-ink-3'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" strokeWidth={active ? 2.25 : 1.75} />
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-brand text-white text-[10px] tabular-nums font-semibold flex items-center justify-center">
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
