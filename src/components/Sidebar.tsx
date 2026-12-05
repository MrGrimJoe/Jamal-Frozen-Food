import React from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Package,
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
    if (syncStatus === 'syncing') return 'Synchronizing...';
    if (syncStatus === 'offline') return pendingCount > 0 ? `Offline · ${pendingCount} pending` : 'Offline';
    if (syncStatus === 'pending') return `Pending sync (${pendingCount})`;
    if (syncStatus === 'error') return `Sync error (${pendingCount})`;
    return 'Online · Synced';
  })();

  const SyncIcon = () => {
    if (syncStatus === 'syncing') return <RefreshCw className="w-4 h-4 animate-spin text-teal-700 shrink-0" />;
    if (syncStatus === 'offline') return <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />;
    if (syncStatus === 'error') return <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />;
    if (syncStatus === 'pending') return <RefreshCw className="w-4 h-4 text-amber-600 shrink-0" />;
    return <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />;
  };

  const navItems: Array<{ id: AppSection; label: string; icon: React.ReactNode; meta?: string }> = [
    { id: 'items', label: 'Items', icon: <Package className="w-5 h-5 shrink-0" /> },
    {
      id: 'billing',
      label: 'Billing',
      icon: <Receipt className="w-5 h-5 shrink-0" />,
      meta: cartCount > 0 ? `${cartCount} · ${formatPkr(cartTotalPaisa)}` : undefined,
    },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-5 h-5 shrink-0" /> },
  ];

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden md:flex flex-col bg-white border-r border-slate-200 shrink-0 transition-all duration-150 ${
          collapsed ? 'w-[72px]' : 'w-[228px]'
        }`}
      >
        <div className="h-14 px-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <img src="/icon.svg" alt="Jamal Frozen Food" className="w-7 h-7 rounded-lg shrink-0" />
              <span className="font-display font-bold text-sm text-slate-900 truncate">
                Jamal Frozen Food
              </span>
            </div>
          )}
          {collapsed && (
            <img src="/icon.svg" alt="Jamal Frozen Food" className="w-7 h-7 rounded-lg mx-auto" />
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-7 h-7 flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0 cursor-pointer"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1">
          {navItems.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full min-h-[42px] px-3 rounded-lg flex items-center gap-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {item.icon}
                {!collapsed && (
                  <div className="flex items-center justify-between flex-1 min-w-0">
                    <span>{item.label}</span>
                    {item.meta && (
                      <span className="text-[11px] font-mono text-teal-700 truncate ml-2">
                        {cartCount}
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-slate-200 space-y-1.5">
          {conflictCount > 0 && (
            <button
              type="button"
              onClick={onOpenConflicts}
              className="w-full min-h-[38px] px-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2 text-xs font-medium hover:bg-amber-100 cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
              {!collapsed && <span className="truncate">{conflictCount} Stock Conflict(s)</span>}
            </button>
          )}

          <button
            type="button"
            onClick={onManualSync}
            title={syncLabel}
            className="w-full min-h-[38px] px-3 rounded-lg text-xs text-slate-600 hover:bg-slate-100 flex items-center gap-2.5 transition-colors cursor-pointer"
          >
            <SyncIcon />
            {!collapsed && <span className="truncate">{syncLabel}</span>}
          </button>

          {!collapsed && <PWAInstallButton />}

          <div className="flex items-center gap-1 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              title="Settings"
              className={`flex-1 min-h-[40px] px-3 rounded-lg flex items-center gap-2.5 text-sm font-medium transition-colors cursor-pointer ${
                activeSection === 'settings'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Settings</span>}
            </button>
            {!collapsed && (
              <button
                type="button"
                onClick={onSignOut}
                title="Lock / Sign Out"
                aria-label="Lock or sign out"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Compact Top Header (<= 52px height) */}
      <header className="no-print md:hidden sticky top-0 z-30 h-[50px] bg-white/95 backdrop-blur-sm border-b border-slate-200 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <img src="/icon.svg" alt="Jamal Frozen Food" className="w-6 h-6 rounded-md shrink-0" />
          <span className="font-display font-bold text-sm text-slate-900 truncate">
            Jamal Frozen Food
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {conflictCount > 0 && (
            <button
              type="button"
              onClick={onOpenConflicts}
              aria-label="Stock conflicts"
              className="min-w-[36px] min-h-[36px] px-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-center gap-1 text-xs font-medium"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{conflictCount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onManualSync}
            aria-label={syncLabel}
            className="min-h-[36px] px-2 rounded-lg border border-slate-200 bg-slate-50 flex items-center gap-1.5 text-[11px] font-medium text-slate-700"
          >
            <SyncIcon />
            <span className="max-w-[92px] truncate">
              {syncStatus === 'offline' ? 'Offline' : pendingCount > 0 ? `${pendingCount} pend.` : 'Synced'}
            </span>
          </button>
          <PWAInstallButton compact />
        </div>
      </header>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Primary navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-sm border-t border-slate-200 grid grid-cols-4 h-16 pb-safe"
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
                active ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-teal-700 text-white text-[10px] font-mono flex items-center justify-center">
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
