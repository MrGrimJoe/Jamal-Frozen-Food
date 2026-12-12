/**
 * Receipt numbers look like `JFF-20261211-0007`: the shop prefix, the day, then a sequence that restarts each day.
 * The server and the offline (on-device) billing path both use this one function so every receipt has the same format.
 */

export const RECEIPT_PREFIX = 'JFF';

/** `JFF-20261211-` for an ISO timestamp or date. */
export function receiptDayPrefix(isoDate: string): string {
  return `${RECEIPT_PREFIX}-${isoDate.slice(0, 10).replace(/-/g, '')}-`;
}

/**
 * Next free receipt number for the day of `isoDate`, given the receipt numbers already known
 * (numbers from other days are ignored). If a number in the sequence is already taken, it is skipped.
 */
export function nextReceiptNumber(isoDate: string, existing: Iterable<string>): string {
  const prefix = receiptDayPrefix(isoDate);
  const taken = new Set(existing);
  let seq = 1;
  for (const number of taken) if (number.startsWith(prefix)) seq += 1;
  while (taken.has(`${prefix}${String(seq).padStart(4, '0')}`)) seq += 1;
  return `${prefix}${String(seq).padStart(4, '0')}`;
}
