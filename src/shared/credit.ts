import type { Bill } from './types.ts';
import { owedPaisa } from './billMoney.ts';

/**
 * Credit sales ("udhar"): a bill can be left unpaid against a named customer and settled later.
 * Bills made before this feature have no payment_status and count as paid.
 */

export const CUSTOMER_NAME_MAX = 80;
export const CUSTOMER_PHONE_MAX = 30;

type CreditFields = Pick<Bill, 'status'> & Partial<Pick<Bill, 'payment_status' | 'customer_name' | 'total_paisa' | 'paid_paisa'>>;

/** True while money is still owed: a completed bill left unpaid. Voided bills owe nothing. */
export function isUnpaid(bill: CreditFields): boolean {
  return bill.status === 'completed' && bill.payment_status === 'unpaid';
}

export function cleanCustomerName(name: string | null | undefined): string {
  return (name ?? '').replace(/\s+/g, ' ').trim().slice(0, CUSTOMER_NAME_MAX);
}

/** Typing "Pizza Hub /chachoo" marks a bill for the Chachoo tab; the tag is kept in the saved name but never shown. */
const CHACHOO_TAG = /\s*\/chachoo\b/gi;

export function hasChachooTag(name: string | null | undefined): boolean {
  return /\/chachoo\b/i.test(name ?? '');
}

/** The customer's name as people should see it: the /chachoo tag removed. */
export function customerDisplayName(name: string | null | undefined): string {
  return cleanCustomerName((name ?? '').replace(CHACHOO_TAG, ' '));
}

export function cleanCustomerPhone(phone: string | null | undefined): string {
  return (phone ?? '').replace(/[^\d+\-() ]/g, '').trim().slice(0, CUSTOMER_PHONE_MAX);
}

/** Customers are matched ignoring case and extra spaces, so "Ali  Raza" and "ali raza" are one person. */
export function customerKey(name: string | null | undefined): string {
  return cleanCustomerName(name).toLowerCase();
}

export function outstandingPaisa(bills: Array<CreditFields & Pick<Bill, 'total_paisa'>>): number {
  return bills.reduce((sum, b) => sum + owedPaisa(b), 0);
}

export interface CustomerBalance {
  name: string;
  phone: string;
  billCount: number;
  owedPaisa: number;
  oldestIso: string;
}

/** Who owes what, largest balance first. Only unpaid, non-voided bills count. */
export function balancesByCustomer(
  bills: Array<CreditFields & Pick<Bill, 'total_paisa' | 'created_at'> & Partial<Pick<Bill, 'customer_phone'>>>
): CustomerBalance[] {
  const map = new Map<string, CustomerBalance>();
  for (const b of bills) {
    if (!isUnpaid(b)) continue;
    const key = customerKey(customerDisplayName(b.customer_name)) || '(no name)';
    const entry = map.get(key) ?? {
      name: customerDisplayName(b.customer_name) || 'No name',
      phone: '',
      billCount: 0,
      owedPaisa: 0,
      oldestIso: b.created_at,
    };
    entry.billCount += 1;
    entry.owedPaisa += owedPaisa(b);
    if (b.created_at < entry.oldestIso) entry.oldestIso = b.created_at;
    if (!entry.phone && b.customer_phone) entry.phone = b.customer_phone;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.owedPaisa - a.owedPaisa);
}

/** What the cashier has entered on screen for a credit sale before the bill is completed. */
export interface CreditDraft {
  on: boolean;
  name: string;
  phone: string;
}

export const EMPTY_CREDIT: CreditDraft = { on: false, name: '', phone: '' };
