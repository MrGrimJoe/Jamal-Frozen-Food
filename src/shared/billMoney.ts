/** Part payments and bill edits, shared by the server and the offline store so they cannot drift. */
import type { Bill, BillItem, BillWithItems, DiscountType, PaymentMethod, Product } from './types.ts';
import { cleanCustomerName, cleanCustomerPhone } from './credit.ts';
import { productLabel } from './productLabel.ts';

export interface BillPayment { id: string; amount_paisa: number; method: PaymentMethod; paid_at: string }

export interface BillEdit {
  edit_id: string;
  base_revision: number;
  items: Array<{ product_id: string; qty: number; unit_price_paisa: number }>;
  discount_type: DiscountType;
  discount_value: number;
  customer_name?: string;
  customer_phone?: string;
  /** New sale date and time (ISO). Leave out to keep the bill's date. */
  created_at?: string;
  edited_at: string;
}

type Money = Pick<Bill, 'status' | 'payment_status' | 'total_paisa' | 'paid_paisa'>;

export const owedPaisa = (b: Money): number =>
  b.status === 'completed' && b.payment_status === 'unpaid' ? Math.max(0, b.total_paisa - (b.paid_paisa ?? 0)) : 0;

export const receivedPaisa = (b: Money): number =>
  b.payment_status === 'unpaid' ? (b.paid_paisa ?? 0) : b.total_paisa;

export function paymentHistory(b: Bill): BillPayment[] {
  const list = JSON.parse(b.payments_json || '[]') as BillPayment[];
  if (list.length || b.payment_status === 'unpaid') return list;
  return [{ id: b.id, amount_paisa: b.total_paisa, method: b.payment_method, paid_at: b.paid_at || b.created_at }];
}

/** Returns the bill unchanged when this payment id is already recorded (a retried sync). */
export function applyPayment<T extends Bill>(bill: T, p: BillPayment): T {
  const history = paymentHistory(bill);
  if (history.some((h) => h.id === p.id)) return bill;
  if (bill.status === 'voided') throw new Error('A voided bill cannot take payments.');
  const owed = owedPaisa(bill);
  if (!Number.isInteger(p.amount_paisa) || p.amount_paisa <= 0) throw new Error('Enter an amount greater than zero.');
  if (p.amount_paisa > owed) throw new Error('That is more than is still owed on this bill.');
  const done = p.amount_paisa === owed;
  return {
    ...bill,
    paid_paisa: (bill.paid_paisa ?? 0) + p.amount_paisa,
    payments_json: JSON.stringify([...history, p]),
    payment_status: done ? 'paid' : 'unpaid',
    payment_method: done ? p.method : bill.payment_method,
    paid_at: done ? p.paid_at : null,
  };
}

export function applyEdit(bill: BillWithItems, edit: BillEdit, products: Map<string, Product>) {
  if (bill.status === 'voided') throw new Error('A voided bill cannot be edited.');
  if ((bill.revision ?? 0) !== edit.base_revision) {
    throw new Error('This bill was changed on another device. Reopen it and try again.');
  }
  if (!edit.items.length) throw new Error('A bill needs at least one item. Void it instead.');

  const items: BillItem[] = edit.items.map((line, i) => {
    const qty = Math.round(line.qty * 1000) / 1000;
    if (!(qty > 0)) throw new Error('Quantity must be greater than zero.');
    if (!Number.isInteger(line.unit_price_paisa) || line.unit_price_paisa < 0) throw new Error('Enter a valid price.');
    const old = bill.items.find((it) => it.product_id === line.product_id);
    const product = products.get(line.product_id);
    if (!old && !product) throw new Error('Item not found.');
    const unitCost = old ? old.unit_cost_paisa : product!.purchase_cost_paisa;
    return {
      id: `${edit.edit_id}-${i}`,
      bill_id: bill.id,
      product_id: line.product_id,
      product_name_snapshot: old ? old.product_name_snapshot : productLabel(product!),
      unit_snapshot: old ? old.unit_snapshot : product!.unit,
      qty,
      unit_price_paisa: line.unit_price_paisa,
      unit_cost_paisa: unitCost,
      line_total_paisa: Math.round(line.unit_price_paisa * qty),
      line_cost_paisa: Math.round(unitCost * qty),
    };
  });

  const subtotal = items.reduce((s, it) => s + it.line_total_paisa, 0);
  const value = Math.max(0, Number(edit.discount_value) || 0);
  const raw =
    edit.discount_type === 'fixed' ? Math.round(value * 100)
    : edit.discount_type === 'percent' ? Math.round((subtotal * Math.min(100, value)) / 100)
    : 0;
  const discount = Math.min(raw, subtotal);
  const total = subtotal - discount;
  const name = cleanCustomerName(edit.customer_name);

  let createdAt = bill.created_at;
  if (edit.created_at && edit.created_at !== bill.created_at) {
    const when = new Date(edit.created_at).getTime();
    if (!Number.isFinite(when)) throw new Error('Enter a valid date for this bill.');
    if (when > new Date(edit.edited_at).getTime() + 60_000) throw new Error('A bill cannot be dated in the future.');
    createdAt = new Date(when).toISOString();
  }

  const received = receivedPaisa(bill);
  let history = paymentHistory(bill);
  const unpaid = received < total;
  if (unpaid && !name) throw new Error('Add the customer name: part of this bill is now unpaid.');
  if (received > total) {
    history = [...history, { id: `${edit.edit_id}-refund`, amount_paisa: total - received, method: 'cash', paid_at: edit.edited_at }];
  }

  // Positive delta = more was sold than before, so stock goes down by that much.
  const delta = new Map<string, number>();
  for (const it of items) delta.set(it.product_id, (delta.get(it.product_id) ?? 0) + it.qty);
  for (const it of bill.items) delta.set(it.product_id, (delta.get(it.product_id) ?? 0) - it.qty);
  const stock = [...delta]
    .map(([product_id, d]) => ({ product_id, delta: Math.round(d * 1000) / 1000 }))
    .filter((s) => s.delta !== 0);

  const updated: BillWithItems = {
    ...bill,
    items,
    subtotal_paisa: subtotal,
    discount_type: edit.discount_type,
    discount_value: value,
    discount_paisa: discount,
    total_paisa: total,
    customer_name: name || null,
    customer_phone: cleanCustomerPhone(edit.customer_phone) || null,
    payment_status: unpaid ? 'unpaid' : 'paid',
    paid_paisa: unpaid ? received : total,
    // A bill paid at the counter moves its payment time along with its sale date.
    paid_at: unpaid ? null : bill.paid_at && bill.paid_at !== bill.created_at ? bill.paid_at : createdAt,
    created_at: createdAt,
    payments_json: JSON.stringify(history),
    revision: (bill.revision ?? 0) + 1,
    last_edit_id: edit.edit_id,
  };
  return { bill: updated, stock, refundPaisa: Math.max(0, received - total) };
}
