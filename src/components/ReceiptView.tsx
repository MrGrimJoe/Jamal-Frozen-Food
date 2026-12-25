import React from 'react';
import type { BillWithItems, BusinessSettings } from '../shared/types.ts';
import { formatAmount, formatDateTime, formatPkr, formatQty } from '../lib/currency.ts';
import { billPaymentLabel } from '../shared/paymentLabel.ts';
import { owedPaisa } from '../shared/billMoney.ts';
import { customerDisplayName, isUnpaid } from '../shared/credit.ts';

interface ReceiptViewProps {
  bill: BillWithItems;
  settings: BusinessSettings;
}

export const ReceiptView: React.FC<ReceiptViewProps> = ({ bill, settings }) => {
  const paperClass =
    settings.receipt_paper_size === '58mm'
      ? 'receipt-sheet-58mm max-w-[260px]'
      : settings.receipt_paper_size === 'a4'
        ? 'receipt-sheet-a4 max-w-[640px]'
        : 'receipt-sheet-80mm max-w-[330px]';

  return (
    <div
      className={`print-only-container mx-auto bg-surface border border-ink/[0.08] shadow-[0_8px_24px_-8px_rgba(11,18,32,0.1)] rounded-2xl p-5 text-ink font-mono text-xs ${paperClass}`}
    >
      <div className="text-center border-b border-dashed border-slate-300 pb-3 mb-3">
        <div className="text-base font-bold tracking-tight font-display">
          {settings.business_name || 'Jamal Frozen Food'}
        </div>
        {settings.address && <div className="text-[11px] text-ink-3 mt-0.5">{settings.address}</div>}
        {settings.phone && <div className="text-[11px] text-ink-3">{settings.phone}</div>}
      </div>

      <div className="space-y-1 text-[11px] border-b border-dashed border-slate-300 pb-2.5 mb-2.5">
        <div className="flex justify-between gap-2">
          <span className="text-ink-3">Receipt #:</span>
          <span className="font-semibold">{bill.receipt_number}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-ink-3">Date:</span>
          <span>{formatDateTime(bill.created_at)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-ink-3">Payment:</span>
          <span>{isUnpaid(bill) ? 'Unpaid (on credit)' : billPaymentLabel(bill)}</span>
        </div>
        {bill.customer_name && (
          <div className="flex justify-between gap-2">
            <span className="text-ink-3">Customer:</span>
            <span className="font-semibold">{customerDisplayName(bill.customer_name)}</span>
          </div>
        )}
        {bill.status === 'voided' && (
          <div className="text-center font-bold text-red-700 border border-red-300 py-1 mt-1.5 rounded-lg">
            VOIDED RECEIPT
          </div>
        )}
      </div>

      <table className="w-full text-[11px] mb-2.5">
        <thead>
          <tr className="border-b border-slate-300 text-ink-3">
            <th className="py-1 text-left font-semibold">Item</th>
            <th className="py-1 pl-3 text-right font-semibold">Qty</th>
            <th className="py-1 pl-3 text-right font-semibold">Price</th>
            <th className="py-1 pl-3 text-right font-semibold">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {bill.items.map((item) => (
            <tr key={item.id}>
              <td className="py-1.5 pr-1.5 align-top font-sans font-medium text-ink">
                {item.product_name_snapshot}
              </td>
              <td className="py-1.5 pl-3 text-right align-top whitespace-nowrap">
                {formatQty(item.qty)} {item.unit_snapshot}
              </td>
              <td className="py-1.5 pl-3 text-right align-top whitespace-nowrap">
                {formatAmount(item.unit_price_paisa)}
              </td>
              <td className="py-1.5 pl-3 text-right align-top font-semibold whitespace-nowrap">
                {formatAmount(item.line_total_paisa)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-1 text-xs">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{formatPkr(bill.subtotal_paisa)}</span>
        </div>
        {bill.discount_paisa > 0 && (
          <div className="flex justify-between text-ink-2">
            <span>
              Discount
              {bill.discount_type === 'percent' ? ` (${bill.discount_value}%)` : ''}
            </span>
            <span>-{formatPkr(bill.discount_paisa)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm font-bold border-t border-slate-300 pt-1.5 mt-1.5">
          <span>TOTAL</span>
          <span>{formatPkr(bill.total_paisa)}</span>
        </div>
        {isUnpaid(bill) && (
          <div className="mt-2 border-2 border-ink rounded-lg py-1.5 text-center text-sm font-bold">
            PAID: {formatPkr(bill.paid_paisa ?? 0)}<br />
            AMOUNT DUE: {formatPkr(owedPaisa(bill))}
          </div>
        )}
      </div>

      {settings.receipt_footer && (
        <div className="mt-4 pt-2.5 border-t border-dashed border-slate-300 text-center text-[11px] text-ink-3 font-sans">
          {settings.receipt_footer}
        </div>
      )}
    </div>
  );
};
