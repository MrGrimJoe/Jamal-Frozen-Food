import type { Bill, BillItem } from './types.ts';
import { customerDisplayName } from './credit.ts';
import { billPaymentLabel } from './paymentLabel.ts';

export interface PushMessage {
  title: string;
  body: string;
  /** Where tapping the notification goes. */
  url: string;
  /** Same tag replaces the older notification instead of stacking. */
  tag: string;
}

export interface StockLine {
  label: string;
  qty: number;
  unit: string;
}

const money = (paisa: number): string => {
  const rupees = paisa / 100;
  return `PKR ${rupees.toLocaleString('en-US', {
    minimumFractionDigits: paisa % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
};

const qtyText = (n: number): string => String(Math.round(n * 1000) / 1000);

function names(items: string[], max: number): string {
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} +${items.length - max} more`;
}

/** One short notification per sale: amount first, then what was sold and how it was paid. */
export function buildSaleMessage(bill: Pick<Bill, 'id' | 'receipt_number' | 'total_paisa' | 'payment_method' | 'payment_status' | 'customer_name'>, items: Pick<BillItem, 'product_name_snapshot' | 'qty'>[]): PushMessage {
  const credit = bill.payment_status === 'unpaid';
  const lines = items.map((i) => `${i.product_name_snapshot}${i.qty !== 1 ? ` ×${qtyText(i.qty)}` : ''}`);
  const who = credit && bill.customer_name ? ` · ${customerDisplayName(bill.customer_name)}` : '';
  return {
    title: `${credit ? 'Credit sale' : 'Sale'} · ${money(bill.total_paisa)}`,
    body: `${names(lines, 2)}\n${billPaymentLabel(bill as Bill)}${who} · ${bill.receipt_number}`,
    url: '/?go=bills',
    tag: `sale-${bill.id}`,
  };
}

/**
 * The single end-of-day alert. Stock comes first because that is what needs action;
 * today's sales are one closing line.
 */
export function buildDailySummary(input: {
  out: StockLine[];
  low: StockLine[];
  salesCount: number;
  salesTotalPaisa: number;
}): PushMessage {
  const { out, low } = input;
  const parts: string[] = [];
  if (out.length > 0) parts.push(`Out: ${names(out.map((i) => i.label), 4)}`);
  if (low.length > 0) {
    parts.push(`Low: ${names(low.map((i) => `${i.label} (${qtyText(i.qty)} left)`), 3)}`);
  }
  parts.push(
    input.salesCount === 0
      ? 'No sales today'
      : `Today: ${input.salesCount} ${input.salesCount === 1 ? 'sale' : 'sales'} · ${money(input.salesTotalPaisa)}`
  );

  const title =
    out.length === 0 && low.length === 0
      ? 'Stock check: all items in stock'
      : `Stock check: ${[out.length ? `${out.length} out` : '', low.length ? `${low.length} low` : ''].filter(Boolean).join(' · ')}`;

  return { title, body: parts.join('\n'), url: '/?go=stock', tag: 'daily-summary' };
}
