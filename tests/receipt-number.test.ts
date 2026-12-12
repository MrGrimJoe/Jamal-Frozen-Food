import { describe, expect, it } from 'vitest';
import { nextReceiptNumber, receiptDayPrefix } from '../src/shared/receiptNumber.ts';

describe('receipt numbers', () => {
  it('starts each day at 0001 in the JFF-YYYYMMDD-NNNN format', () => {
    expect(nextReceiptNumber('2026-12-11T09:30:00.000Z', [])).toBe('JFF-20261211-0001');
  });

  it('continues the sequence for the same day and ignores other days', () => {
    const existing = ['JFF-20261211-0001', 'JFF-20261211-0002', 'JFF-20261210-0007'];
    expect(nextReceiptNumber('2026-12-11T18:00:00.000Z', existing)).toBe('JFF-20261211-0003');
    expect(nextReceiptNumber('2026-12-12T08:00:00.000Z', existing)).toBe('JFF-20261212-0001');
  });

  it('skips a number that is already taken instead of reusing it', () => {
    const existing = ['JFF-20261211-0002', 'JFF-20261211-0003'];
    expect(nextReceiptNumber('2026-12-11T10:00:00.000Z', existing)).toBe('JFF-20261211-0004');
  });

  it('keeps counting past 9999 without truncating', () => {
    const existing = Array.from({ length: 9999 }, (_, i) => `JFF-20261211-${String(i + 1).padStart(4, '0')}`);
    expect(nextReceiptNumber('2026-12-11T10:00:00.000Z', existing)).toBe('JFF-20261211-10000');
  });

  it('exposes the day prefix used for lookups', () => {
    expect(receiptDayPrefix('2026-01-05')).toBe('JFF-20260105-');
  });
});

import { paymentLabel } from '../src/shared/paymentLabel.ts';

describe('payment labels', () => {
  it('reads naturally on screen, receipts and exports', () => {
    expect(paymentLabel('cash')).toBe('Cash');
    expect(paymentLabel('bank_transfer')).toBe('Bank transfer');
    expect(paymentLabel('other')).toBe('Other');
  });
});
