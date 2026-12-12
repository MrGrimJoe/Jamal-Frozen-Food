import type { PaymentMethod } from './types.ts';

const LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  other: 'Other',
};

/** Human-readable payment method, used on screen, on receipts and in exports. */
export function paymentLabel(method: PaymentMethod): string {
  return LABELS[method] ?? method;
}
