import React from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import type { SyncConflict } from '../shared/types.ts';
import { formatDateTime } from '../lib/currency.ts';
import { ModalFrame } from './ModalFrame.tsx';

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
    <ModalFrame onClose={onClose} label="Multi-device stock reconciliation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-xl bg-white border border-slate-900/[0.08] rounded-2xl shadow-[0_24px_60px_-15px_rgba(11,18,32,0.28)] overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1220]">
                Multi-Device Stock Reconciliation
              </h2>
              <p className="text-xs text-[#526075]">
                Offline transactions were preserved; review stock discrepancies below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {unresolved.length === 0 ? (
            <p className="text-sm text-[#526075] text-center py-6">
              All synchronization conflicts have been reviewed.
            </p>
          ) : (
            unresolved.map((c) => (
              <div
                key={c.id}
                className="border border-amber-200 bg-amber-50/70 rounded-xl p-3.5 space-y-2"
              >
                <div className="text-xs text-[#526075] font-mono">
                  Detected {formatDateTime(c.detected_at)} · Tx {c.client_tx_id.slice(0, 8)}
                </div>
                <p className="text-sm text-[#0B1220]">{c.details}</p>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenStockAdjust();
                    }}
                    className="px-3 py-1.5 rounded-xl border border-slate-900/[0.1] bg-white text-xs font-medium text-[#334155] hover:bg-slate-50 cursor-pointer"
                  >
                    Adjust Physical Stock
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolve(c.id)}
                    className="px-3 py-1.5 rounded-xl bg-[#0D6E6E] text-white text-xs font-semibold hover:bg-[#0A5A5A] flex items-center gap-1 cursor-pointer"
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
    </ModalFrame>
  );
};
