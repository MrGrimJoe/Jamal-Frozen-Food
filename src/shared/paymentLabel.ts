import type { Bill, PaymentMethod } from './types.ts';

const LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  other: 'Other',
};

/** Human-readable payment method, used on screen, on receipts and in exports. */
export function paymentLabel(method: PaymentMethod): string {
  return LABELS[method] ?? method;
}

/** What to show for a bill's payment: "Unpaid" while it is owed on credit, otherwise the method used. */
export function billPaymentLabel(bill: Pick<Bill, 'payment_method' | 'payment_status'>): string {
  return bill.payment_status === 'unpaid' ? 'Unpaid' : paymentLabel(bill.payment_method);
}
