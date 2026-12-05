import React from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import type { SyncConflict } from '../shared/types.ts';
import { formatDateTime } from '../lib/currency.ts';

interface ConflictsModalProps {
  conflicts: SyncConflict[];
  onClose: () => void;
  onResolve: (id: string) => Promise<void>;
  onOpenStockAdjust: () => void;
}

export const ConflictsModal: React.FC<ConflictsModalProps> = ({
  conflicts,
  onClose,
  onResolve,
  onOpenStockAdjust,
}) => {
  const unresolved = conflicts.filter((c) => !c.resolved);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Multi-Device Stock Reconciliation
              </h2>
              <p className="text-xs text-slate-500">
                Offline transactions were preserved; review stock discrepancies below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {unresolved.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-6">
              All synchronization conflicts have been reviewed.
            </p>
          ) : (
            unresolved.map((c) => (
              <div
                key={c.id}
                className="border border-amber-200 bg-amber-50/70 rounded-xl p-3.5 space-y-2"
              >
                <div className="text-xs text-slate-500 font-mono">
                  Detected {formatDateTime(c.detected_at)} · Tx {c.client_tx_id.slice(0, 8)}
                </div>
                <p className="text-sm text-slate-900">{c.details}</p>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenStockAdjust();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Adjust Physical Stock
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolve(c.id)}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Mark Reviewed</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
