/** One line of a stock receipt, as far as cancelling it is concerned. */
export interface ReceiptLineCheck {
  label: string;
  unit: string;
  received: number;
  onHand: number;
}

/**
 * A receipt can only be cancelled while all the stock it added is still on the shelf.
 * Returns a message naming what is missing, or null when it is safe.
 */
export function receiptVoidBlocker(lines: ReceiptLineCheck[]): string | null {
  const short = lines.filter((l) => l.onHand + 1e-9 < l.received);
  if (short.length === 0) return null;
  const parts = short.map(
    (l) => `${l.label}: ${fmt(l.received)} came in but only ${fmt(l.onHand)} ${l.unit} left`
  );
  return `This stock has already been sold or used, so the receipt can't be cancelled. ${parts.join('; ')}. Use Adjust stock to correct the count instead.`;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
