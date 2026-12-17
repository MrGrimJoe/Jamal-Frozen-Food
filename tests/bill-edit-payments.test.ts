import { describe, it, expect } from 'vitest';
import { applyEdit, applyPayment, owedPaisa, type BillEdit } from '../src/shared/billMoney.ts';
import type { BillWithItems, Product } from '../src/shared/types.ts';

const bill = (over: Partial<BillWithItems> = {}): BillWithItems => ({
  id: 'b', receipt_number: 'R1', client_tx_id: 't', subtotal_paisa: 2_000_000, discount_type: 'none', discount_value: 0,
  discount_paisa: 0, total_paisa: 2_000_000, payment_method: 'other', payment_status: 'unpaid', customer_name: 'Ali',
  status: 'completed', device_id: 'd', created_at: '2026-01-01T00:00:00Z', voided_at: null,
  items: [{ id: 'i', bill_id: 'b', product_id: 'p', product_name_snapshot: 'Kabab', unit_snapshot: 'kg', qty: 20,
    unit_price_paisa: 100_000, unit_cost_paisa: 60_000, line_total_paisa: 2_000_000, line_cost_paisa: 1_200_000 }],
  ...over,
});
const pay = (id: string, amount_paisa: number) => ({ id, amount_paisa, method: 'cash' as const, paid_at: '2026-01-02T00:00:00Z' });
const edit = (qty: number): BillEdit => ({ edit_id: 'e', base_revision: 0, items: [{ product_id: 'p', qty, unit_price_paisa: 100_000 }],
  discount_type: 'none', discount_value: 0, customer_name: 'Ali', edited_at: '2026-01-03T00:00:00Z' });
const none = new Map<string, Product>();

describe('part payments', () => {
  it('takes 12k then 8k, once each', () => {
    const first = applyPayment(bill(), pay('a', 1_200_000));
    expect(owedPaisa(first)).toBe(800_000);
    expect(applyPayment(first, pay('a', 1_200_000))).toBe(first);
    expect(() => applyPayment(first, pay('x', 900_000))).toThrow();
    expect(applyPayment(first, pay('b', 800_000)).payment_status).toBe('paid');
  });
});

describe('bill edits', () => {
  it('moves only the difference and keeps the date and cost', () => {
    const r = applyEdit(bill(), edit(19.5), none);
    expect(r.stock).toEqual([{ product_id: 'p', delta: -0.5 }]);
    expect(r.bill.created_at).toBe('2026-01-01T00:00:00Z');
    expect(r.bill.items[0].line_cost_paisa).toBe(1_170_000);
  });
  it('refunds when a paid bill shrinks and owes when it grows', () => {
    const paid = bill({ payment_status: 'paid', payment_method: 'cash' });
    expect(applyEdit(paid, edit(19), none).refundPaisa).toBe(100_000);
    expect(owedPaisa(applyEdit(paid, edit(21), none).bill)).toBe(100_000);
  });
  it('rejects a stale edit', () => {
    expect(() => applyEdit(bill({ revision: 1 }), edit(1), none)).toThrow();
  });
});
