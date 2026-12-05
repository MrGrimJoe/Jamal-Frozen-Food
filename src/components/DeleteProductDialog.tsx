import React, { useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Product } from '../shared/types.ts';
import { productLabel } from '../shared/productLabel.ts';
import { formatQty } from '../lib/currency.ts';

interface DeleteProductDialogProps {
  product: Product;
  onCancel: () => void;
  onConfirm: (product: Product) => Promise<void>;
}

export const DeleteProductDialog: React.FC<DeleteProductDialogProps> = ({ product, onCancel, onConfirm }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Move focus into the dialog without pre-selecting either button, and let Escape cancel.
  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(product);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete this item.');
      setBusy(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-4" role="alertdialog" aria-modal="true" aria-labelledby="delete-product-title">
      <div ref={panelRef} tabIndex={-1} className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden focus:outline-none">
        <div className="px-5 pt-5 pb-4 flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="delete-product-title" className="text-base font-bold text-slate-900">
              Delete this item?
            </h2>
            <p className="mt-1 text-sm font-semibold text-slate-800 break-words">{productLabel(product)}</p>
            <p className="mt-2 text-sm text-slate-600">
              An item that was never sold is erased. One that appears on past bills or receipts is archived instead, so
              your records stay correct.
            </p>
            {product.current_qty > 0 && (
              <p className="mt-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                This item still has {formatQty(product.current_qty)} {product.unit} in stock.
              </p>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="min-h-[42px] px-4 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
          >
            {busy ? 'Deleting…' : 'Delete Item'}
          </button>
        </div>
      </div>
    </div>
  );
};
