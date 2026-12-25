import type { BillWithItems, BusinessSettings } from '../shared/types.ts';
import { formatAmount, formatDateTime, formatPkr, formatQty } from './currency.ts';
import { billPaymentLabel } from '../shared/paymentLabel.ts';
import { owedPaisa } from '../shared/billMoney.ts';
import { customerDisplayName, isUnpaid } from '../shared/credit.ts';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPrintableReceiptHtml(
  bill: BillWithItems,
  settings: BusinessSettings
): string {
  const widthMm =
    settings.receipt_paper_size === '58mm'
      ? '54mm'
      : settings.receipt_paper_size === 'a4'
        ? '180mm'
        : '74mm';
  const fontSize =
    settings.receipt_paper_size === '58mm'
      ? '11px'
      : settings.receipt_paper_size === 'a4'
        ? '13px'
        : '12px';

  const businessName = escapeHtml(settings.business_name || 'Jamal Frozen Food');
  const address = settings.address ? `<div>${escapeHtml(settings.address)}</div>` : '';
  const phone = settings.phone ? `<div>${escapeHtml(settings.phone)}</div>` : '';
  const footer = settings.receipt_footer
    ? `<div class="footer">${escapeHtml(settings.receipt_footer)}</div>`
    : '';

  const rows = bill.items
    .map(
      (item) => `
      <tr>
        <td class="item-name">${escapeHtml(item.product_name_snapshot)}</td>
        <td class="num">${escapeHtml(formatQty(item.qty))} ${escapeHtml(item.unit_snapshot)}</td>
        <td class="num">${formatAmount(item.unit_price_paisa)}</td>
        <td class="num bold">${formatAmount(item.line_total_paisa)}</td>
      </tr>`
    )
    .join('');

  const discountRow =
    bill.discount_paisa > 0
      ? `<div class="sum-row">
           <span>Discount${bill.discount_type === 'percent' ? ` (${bill.discount_value}%)` : ''}</span>
           <span>-${escapeHtml(formatPkr(bill.discount_paisa))}</span>
         </div>`
      : '';

  const voidBanner =
    bill.status === 'voided'
      ? `<div class="void-box">VOIDED RECEIPT</div>`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Receipt ${escapeHtml(bill.receipt_number)} — ${businessName}</title>
  <style>
    @page { margin: 6mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      padding: 16px;
      width: 100%;
      max-width: ${widthMm};
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: ${fontSize};
      color: #0b1220;
      background: #ffffff;
      line-height: 1.4;
    }
    .header { text-align: center; border-bottom: 1px dashed #94a3b8; padding-bottom: 10px; margin-bottom: 10px; }
    .brand { font-family: system-ui, -apple-system, sans-serif; font-size: 16px; font-weight: 700; }
    .meta { border-bottom: 1px dashed #94a3b8; padding-bottom: 8px; margin-bottom: 8px; font-size: 11px; }
    .meta-row, .sum-row { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; }
    .void-box { margin-top: 6px; padding: 4px; text-align: center; font-weight: 700; border: 1px solid #b91c1c; color: #b91c1c; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 11px; }
    th { text-align: left; border-bottom: 1px solid #cbd5e1; padding: 4px 0; color: #475569; }
    th.num, td.num { text-align: right; white-space: nowrap; }
    td { padding: 5px 0; vertical-align: top; border-bottom: 1px solid #f1f5f9; }
    td.item-name { font-family: system-ui, -apple-system, sans-serif; font-weight: 500; padding-right: 6px; }
    .bold { font-weight: 700; }
    .totals { border-top: 1px dashed #94a3b8; padding-top: 8px; }
    .grand-total { display: flex; justify-content: space-between; font-size: 14px; font-weight: 700; border-top: 1px solid #cbd5e1; padding-top: 6px; margin-top: 6px; }
    .footer { margin-top: 14px; padding-top: 10px; border-top: 1px dashed #94a3b8; text-align: center; font-family: system-ui, -apple-system, sans-serif; font-size: 11px; color: #475569; }
    .print-btn { display: block; width: 100%; margin-top: 16px; padding: 10px; border: 0; border-radius: 8px; background: #4B1D6B; color: #fff; font-weight: 600; cursor: pointer; }
    @media print {
      body { padding: 0; }
      .print-btn { display: none; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">${businessName}</div>
    ${address}
    ${phone}
  </div>
  <div class="meta">
    <div class="meta-row"><span>Receipt #:</span><span class="bold">${escapeHtml(bill.receipt_number)}</span></div>
    <div class="meta-row"><span>Date:</span><span>${escapeHtml(formatDateTime(bill.created_at))}</span></div>
    <div class="meta-row"><span>Payment:</span><span>${escapeHtml(isUnpaid(bill) ? 'Unpaid (on credit)' : billPaymentLabel(bill))}</span></div>
    ${bill.customer_name ? `<div class="meta-row"><span>Customer:</span><span>${escapeHtml(customerDisplayName(bill.customer_name))}</span></div>` : ''}
    ${voidBanner}
  </div>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Qty</th>
        <th class="num">Price</th>
        <th class="num">Total</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div class="sum-row"><span>Subtotal</span><span>${escapeHtml(formatPkr(bill.subtotal_paisa))}</span></div>
    ${discountRow}
    <div class="grand-total"><span>TOTAL</span><span>${escapeHtml(formatPkr(bill.total_paisa))}</span></div>
    ${isUnpaid(bill) ? `<div style="margin-top:8px;padding:5px;border:1.5px solid #000;text-align:center;font-weight:700;">PAID: ${escapeHtml(formatPkr(bill.paid_paisa ?? 0))}<br>AMOUNT DUE: ${escapeHtml(formatPkr(owedPaisa(bill)))}</div>` : ''}
  </div>
  ${footer}
  <button class="print-btn" onclick="window.print()">Print Receipt</button>
</body>
</html>`;
}

export function buildPlainReceiptText(
  bill: BillWithItems,
  settings: BusinessSettings
): string {
  const lines: string[] = [
    settings.business_name || 'Jamal Frozen Food',
    ...(settings.address ? [settings.address] : []),
    ...(settings.phone ? [settings.phone] : []),
    '--------------------------------',
    `Receipt: ${bill.receipt_number}`,
    `Date:    ${formatDateTime(bill.created_at)}`,
    `Payment: ${isUnpaid(bill) ? 'Unpaid (on credit)' : billPaymentLabel(bill)}`,
    ...(bill.customer_name ? [`Customer: ${customerDisplayName(bill.customer_name)}`] : []),
    ...(bill.status === 'voided' ? ['*** VOIDED RECEIPT ***'] : []),
    '--------------------------------',
  ];

  for (const item of bill.items) {
    lines.push(
      `${item.product_name_snapshot} (${formatQty(item.qty)} ${item.unit_snapshot} x ${formatAmount(item.unit_price_paisa)}) = ${formatPkr(item.line_total_paisa)}`
    );
  }

  lines.push('--------------------------------');
  lines.push(`Subtotal: ${formatPkr(bill.subtotal_paisa)}`);
  if (bill.discount_paisa > 0) {
    lines.push(`Discount: -${formatPkr(bill.discount_paisa)}`);
  }
  lines.push(`TOTAL:    ${formatPkr(bill.total_paisa)}`);
  if (isUnpaid(bill)) lines.push(`PAID: ${formatPkr(bill.paid_paisa ?? 0)}`, `AMOUNT DUE: ${formatPkr(owedPaisa(bill))}`);
  if (settings.receipt_footer) {
    lines.push('--------------------------------');
    lines.push(settings.receipt_footer);
  }
  return lines.join('\n');
}

export function downloadReceiptHtml(
  bill: BillWithItems,
  settings: BusinessSettings
): void {
  const html = buildPrintableReceiptHtml(bill, settings);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `receipt-${bill.receipt_number}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Invokes browser print and detects if an embedded sandbox iframe silently suppressed it.
 */
export function triggerBrowserPrint(): Promise<{ triggered: boolean; inIframe: boolean }> {
  return new Promise((resolve) => {
    let beforePrintFired = false;
    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    const onBeforePrint = () => {
      beforePrintFired = true;
    };

    window.addEventListener('beforeprint', onBeforePrint, { once: true });

    const start = performance.now();
    try {
      window.print();
    } catch {
      window.removeEventListener('beforeprint', onBeforePrint);
      resolve({ triggered: false, inIframe });
      return;
    }
    const elapsed = performance.now() - start;

    setTimeout(() => {
      window.removeEventListener('beforeprint', onBeforePrint);
      // In Chromium, a genuine print dialog either fires `beforeprint` or blocks JS >80ms.
      // Sandboxed iframes without `allow-modals` return immediately without firing `beforeprint`.
      const triggered = beforePrintFired || elapsed > 80 || !inIframe;
      resolve({ triggered, inIframe });
    }, 120);
  });
}
