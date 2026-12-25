import { customerDisplayName } from '../shared/credit.ts';
import { owedPaisa } from '../shared/billMoney.ts';
import ExcelJS from 'exceljs';
import type {
  BillWithItems,
  BusinessSettings,
  Category,
  Product,
  StockMovement,
  StockReceiptWithItems,
} from '../shared/types.ts';
import { paisaToPkr } from './currency.ts';
import { paymentLabel } from '../shared/paymentLabel.ts';

export interface ExportHistoryDataset {
  generatedAt: string;
  isOfflineExport: boolean;
  pendingSyncCount: number;
  settings: BusinessSettings;
  categories: Category[];
  products: Product[];
  bills: BillWithItems[];
  stockMovements: StockMovement[];
  stockReceipts: StockReceiptWithItems[];
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F766E' },
  };
  row.alignment = { vertical: 'middle' };
  row.height = 24;
}

const PKR_NUM_FMT = '"PKR "#,##0.00';
const QTY_NUM_FMT = '#,##0.###';

export async function generateFullHistoryWorkbook(data: ExportHistoryDataset): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.creator = data.settings.business_name || 'Jamal Frozen Food';
  wb.created = new Date(data.generatedAt);

  const catMap = new Map(data.categories.map((c) => [c.id, c.name]));
  const prodMap = new Map(data.products.map((p) => [p.id, p]));

  // 1. Sales Summary
  const wsSummary = wb.addWorksheet('Sales Summary');
  wsSummary.views = [{ state: 'frozen', ySplit: 1 }];
  wsSummary.columns = [
    { header: 'Date', key: 'date', width: 16 },
    { header: 'Completed Bills', key: 'billCount', width: 18 },
    { header: 'Voided Bills', key: 'voidCount', width: 16 },
    { header: 'Items Sold Qty', key: 'itemsQty', width: 18 },
    { header: 'Subtotal (PKR)', key: 'subtotal', width: 20 },
    { header: 'Discounts (PKR)', key: 'discounts', width: 18 },
    { header: 'Net Sales (PKR)', key: 'netSales', width: 20 },
    { header: 'COGS (PKR)', key: 'cogs', width: 20 },
    { header: 'Gross Profit (PKR)', key: 'grossProfit', width: 22 },
  ];
  styleHeaderRow(wsSummary.getRow(1));

  const dailySummary = new Map<
    string,
    { bills: number; voids: number; qty: number; subtotal: number; discounts: number; total: number; cogs: number }
  >();
  for (const bill of data.bills) {
    const day = bill.created_at.slice(0, 10);
    const entry = dailySummary.get(day) ?? {
      bills: 0,
      voids: 0,
      qty: 0,
      subtotal: 0,
      discounts: 0,
      total: 0,
      cogs: 0,
    };
    if (bill.status === 'voided') {
      entry.voids += 1;
    } else {
      entry.bills += 1;
      entry.subtotal += bill.subtotal_paisa;
      entry.discounts += bill.discount_paisa;
      entry.total += bill.total_paisa;
      for (const item of bill.items) {
        entry.qty += item.qty;
        entry.cogs += item.line_cost_paisa;
      }
    }
    dailySummary.set(day, entry);
  }

  for (const [date, v] of Array.from(dailySummary.entries()).sort(([a], [b]) => b.localeCompare(a))) {
    const row = wsSummary.addRow({
      date,
      billCount: v.bills,
      voidCount: v.voids,
      itemsQty: Math.round(v.qty * 1000) / 1000,
      subtotal: paisaToPkr(v.subtotal),
      discounts: paisaToPkr(v.discounts),
      netSales: paisaToPkr(v.total),
      cogs: paisaToPkr(v.cogs),
      grossProfit: paisaToPkr(v.total - v.cogs),
    });
    row.getCell('itemsQty').numFmt = QTY_NUM_FMT;
    row.getCell('subtotal').numFmt = PKR_NUM_FMT;
    row.getCell('discounts').numFmt = PKR_NUM_FMT;
    row.getCell('netSales').numFmt = PKR_NUM_FMT;
    row.getCell('cogs').numFmt = PKR_NUM_FMT;
    row.getCell('grossProfit').numFmt = PKR_NUM_FMT;
  }

  wsSummary.addRow({});
  wsSummary.addRow({
    date: 'Export Status',
    billCount: data.isOfflineExport
      ? `OFFLINE LOCAL EXPORT (${data.pendingSyncCount} pending sync)`
      : 'SYNCHRONIZED SERVER DATA',
  });

  // 2. Completed Bills (includes voided status clearly labeled so no bill is omitted)
  const wsBills = wb.addWorksheet('Completed Bills');
  wsBills.views = [{ state: 'frozen', ySplit: 1 }];
  wsBills.columns = [
    { header: 'Receipt Number', key: 'receiptNumber', width: 22 },
    { header: 'Date & Time', key: 'createdAt', width: 24 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Payment Status', key: 'paymentStatus', width: 16 },
    { header: 'Payment Method', key: 'paymentMethod', width: 18 },
    { header: 'Customer', key: 'customer', width: 24 },
    { header: 'Customer Phone', key: 'customerPhone', width: 18 },
    { header: 'Paid On', key: 'paidAt', width: 20 },
    { header: 'Subtotal (PKR)', key: 'subtotal', width: 18 },
    { header: 'Discount Type', key: 'discountType', width: 15 },
    { header: 'Discount (PKR)', key: 'discount', width: 18 },
    { header: 'Final Total (PKR)', key: 'total', width: 20 },
    { header: 'Still Owed (PKR)', key: 'owed', width: 18 },
    { header: 'Sync Status', key: 'syncStatus', width: 18 },
    { header: 'Void Reason', key: 'voidReason', width: 28 },
  ];
  styleHeaderRow(wsBills.getRow(1));

  for (const bill of data.bills) {
    const row = wsBills.addRow({
      receiptNumber: bill.receipt_number,
      createdAt: new Date(bill.created_at),
      status: bill.status.toUpperCase(),
      paymentStatus: bill.status === 'voided' ? 'VOIDED' : bill.payment_status === 'unpaid' ? 'UNPAID' : 'PAID',
      // While a credit bill is unpaid there is no payment method yet.
      paymentMethod: bill.payment_status === 'unpaid' ? '' : paymentLabel(bill.payment_method).toUpperCase(),
      customer: customerDisplayName(bill.customer_name),
      customerPhone: bill.customer_phone ?? '',
      paidAt: bill.paid_at && bill.customer_name ? new Date(bill.paid_at) : '',
      subtotal: paisaToPkr(bill.subtotal_paisa),
      discountType: bill.discount_type,
      discount: paisaToPkr(bill.discount_paisa),
      total: paisaToPkr(bill.total_paisa),
      owed: paisaToPkr(owedPaisa(bill)),
      syncStatus: bill.pending_sync ? 'PENDING SYNC' : 'SYNCED',
      voidReason: bill.void_record?.reason ?? '',
    });
    row.getCell('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
    row.getCell('paidAt').numFmt = 'yyyy-mm-dd hh:mm';
    row.getCell('subtotal').numFmt = PKR_NUM_FMT;
    row.getCell('discount').numFmt = PKR_NUM_FMT;
    row.getCell('total').numFmt = PKR_NUM_FMT;
    row.getCell('owed').numFmt = PKR_NUM_FMT;
  }

  // 3. Bill Line Items
  const wsBillItems = wb.addWorksheet('Bill Line Items');
  wsBillItems.views = [{ state: 'frozen', ySplit: 1 }];
  wsBillItems.columns = [
    { header: 'Receipt Number', key: 'receiptNumber', width: 22 },
    { header: 'Bill Status', key: 'billStatus', width: 14 },
    { header: 'Date & Time', key: 'createdAt', width: 24 },
    { header: 'Product Name', key: 'productName', width: 28 },
    { header: 'Unit', key: 'unit', width: 12 },
    { header: 'Quantity', key: 'qty', width: 14 },
    { header: 'Unit Selling Price (PKR)', key: 'unitPrice', width: 22 },
    { header: 'Historical Unit Cost (PKR)', key: 'unitCost', width: 24 },
    { header: 'Line Total (PKR)', key: 'lineTotal', width: 18 },
    { header: 'Line Cost (PKR)', key: 'lineCost', width: 18 },
    { header: 'Sync Status', key: 'syncStatus', width: 16 },
  ];
  styleHeaderRow(wsBillItems.getRow(1));

  for (const bill of data.bills) {
    for (const item of bill.items) {
      const row = wsBillItems.addRow({
        receiptNumber: bill.receipt_number,
        billStatus: bill.status.toUpperCase(),
        createdAt: new Date(bill.created_at),
        productName: item.product_name_snapshot,
        unit: item.unit_snapshot,
        qty: item.qty,
        unitPrice: paisaToPkr(item.unit_price_paisa),
        unitCost: paisaToPkr(item.unit_cost_paisa),
        lineTotal: paisaToPkr(item.line_total_paisa),
        lineCost: paisaToPkr(item.line_cost_paisa),
        syncStatus: bill.pending_sync ? 'PENDING SYNC' : 'SYNCED',
      });
      row.getCell('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
      row.getCell('qty').numFmt = QTY_NUM_FMT;
      row.getCell('unitPrice').numFmt = PKR_NUM_FMT;
      row.getCell('unitCost').numFmt = PKR_NUM_FMT;
      row.getCell('lineTotal').numFmt = PKR_NUM_FMT;
      row.getCell('lineCost').numFmt = PKR_NUM_FMT;
    }
  }

  // 4. Product Catalogue (includes active & inactive historical products)
  const wsProducts = wb.addWorksheet('Product Catalogue');
  wsProducts.views = [{ state: 'frozen', ySplit: 1 }];
  wsProducts.columns = [
    { header: 'SKU', key: 'sku', width: 16 },
    { header: 'Barcode', key: 'barcode', width: 18 },
    { header: 'Product Name', key: 'name', width: 28 },
    { header: 'Brand', key: 'brand', width: 18 },
    { header: 'Size / Pack', key: 'size', width: 16 },
    { header: 'Category', key: 'category', width: 20 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Unit', key: 'unit', width: 12 },
    { header: 'Current Qty', key: 'currentQty', width: 14 },
    { header: 'Low Stock Threshold', key: 'threshold', width: 18 },
    { header: 'Current Purchase Cost (PKR)', key: 'cost', width: 25 },
    { header: 'Selling Price (PKR)', key: 'price', width: 20 },
    { header: 'Stock Value at Cost (PKR)', key: 'stockValue', width: 24 },
  ];
  styleHeaderRow(wsProducts.getRow(1));

  for (const p of data.products) {
    const row = wsProducts.addRow({
      sku: p.sku,
      barcode: p.barcode || '',
      name: p.name,
      brand: p.brand || '',
      size: p.size_label || '',
      category: p.category_id ? catMap.get(p.category_id) || 'Uncategorized' : 'Uncategorized',
      status: p.is_active ? 'ACTIVE' : 'INACTIVE',
      unit: p.unit,
      currentQty: p.current_qty,
      threshold: p.low_stock_threshold,
      cost: paisaToPkr(p.purchase_cost_paisa),
      price: paisaToPkr(p.selling_price_paisa),
      stockValue: paisaToPkr(Math.round(Math.max(0, p.current_qty) * p.purchase_cost_paisa)),
    });
    row.getCell('currentQty').numFmt = QTY_NUM_FMT;
    row.getCell('threshold').numFmt = QTY_NUM_FMT;
    row.getCell('cost').numFmt = PKR_NUM_FMT;
    row.getCell('price').numFmt = PKR_NUM_FMT;
    row.getCell('stockValue').numFmt = PKR_NUM_FMT;
  }

  // 5. Stock Movement History
  const wsMovements = wb.addWorksheet('Stock Movement History');
  wsMovements.views = [{ state: 'frozen', ySplit: 1 }];
  wsMovements.columns = [
    { header: 'Date & Time', key: 'createdAt', width: 24 },
    { header: 'Product Name', key: 'productName', width: 28 },
    { header: 'Movement Type', key: 'movementType', width: 18 },
    { header: 'Qty Change', key: 'qtyChange', width: 14 },
    { header: 'Unit', key: 'unit', width: 12 },
    { header: 'Reason', key: 'reason', width: 34 },
    { header: 'Transaction ID', key: 'txId', width: 36 },
    { header: 'Device ID', key: 'deviceId', width: 16 },
  ];
  styleHeaderRow(wsMovements.getRow(1));

  for (const m of data.stockMovements) {
    const prod = prodMap.get(m.product_id);
    const row = wsMovements.addRow({
      createdAt: new Date(m.created_at),
      productName: m.product_name || prod?.name || m.product_id,
      movementType: m.movement_type.replace('_', ' ').toUpperCase(),
      qtyChange: m.qty_change,
      unit: m.unit || prod?.unit || '',
      reason: m.reason,
      txId: m.tx_id,
      deviceId: m.device_id,
    });
    row.getCell('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
    row.getCell('qtyChange').numFmt = '+#,##0.###;-#,##0.###;0';
  }

  // 6. Profit Calculations (explicitly based on historical bill_items cost, distinct from net profit)
  const wsProfit = wb.addWorksheet('Profit Calculations');
  wsProfit.views = [{ state: 'frozen', ySplit: 1 }];
  wsProfit.columns = [
    { header: 'Receipt Number', key: 'receiptNumber', width: 22 },
    { header: 'Date & Time', key: 'createdAt', width: 24 },
    { header: 'Gross Subtotal (PKR)', key: 'subtotal', width: 20 },
    { header: 'Discount (PKR)', key: 'discount', width: 18 },
    { header: 'Net Revenue (PKR)', key: 'revenue', width: 25 },
    { header: 'Historical COGS (PKR)', key: 'cogs', width: 22 },
    { header: 'Gross Profit (PKR)', key: 'grossProfit', width: 20 },
    { header: 'Gross Margin %', key: 'margin', width: 16 },
    { header: 'Accounting Note', key: 'note', width: 42 },
  ];
  styleHeaderRow(wsProfit.getRow(1));

  for (const bill of data.bills) {
    if (bill.status !== 'completed') continue;
    const cogsPaisa = bill.items.reduce((sum, i) => sum + i.line_cost_paisa, 0);
    const grossProfitPaisa = bill.total_paisa - cogsPaisa;
    const margin = bill.total_paisa > 0 ? grossProfitPaisa / bill.total_paisa : 0;
    const row = wsProfit.addRow({
      receiptNumber: bill.receipt_number,
      createdAt: new Date(bill.created_at),
      subtotal: paisaToPkr(bill.subtotal_paisa),
      discount: paisaToPkr(bill.discount_paisa),
      revenue: paisaToPkr(bill.total_paisa),
      cogs: paisaToPkr(cogsPaisa),
      grossProfit: paisaToPkr(grossProfitPaisa),
      margin,
      note: 'Gross profit only (excludes rent, electricity, salaries & operating expenses)',
    });
    row.getCell('createdAt').numFmt = 'yyyy-mm-dd hh:mm';
    row.getCell('subtotal').numFmt = PKR_NUM_FMT;
    row.getCell('discount').numFmt = PKR_NUM_FMT;
    row.getCell('revenue').numFmt = PKR_NUM_FMT;
    row.getCell('cogs').numFmt = PKR_NUM_FMT;
    row.getCell('grossProfit').numFmt = PKR_NUM_FMT;
    row.getCell('margin').numFmt = '0.0%';
  }

  // 7. Stock Receipts
  const wsReceipts = wb.addWorksheet('Stock Receipts');
  wsReceipts.views = [{ state: 'frozen', ySplit: 1 }];
  wsReceipts.columns = [
    { header: 'Receipt Reference', key: 'receiptRef', width: 22 },
    { header: 'Received Date', key: 'receivedAt', width: 22 },
    { header: 'Supplier', key: 'supplier', width: 24 },
    { header: 'Product Name', key: 'productName', width: 28 },
    { header: 'Quantity', key: 'qty', width: 14 },
    { header: 'Unit Cost (PKR)', key: 'unitCost', width: 18 },
    { header: 'Line Total Cost (PKR)', key: 'lineCost', width: 22 },
    { header: 'Notes', key: 'notes', width: 28 },
    { header: 'Sync Status', key: 'syncStatus', width: 16 },
  ];
  styleHeaderRow(wsReceipts.getRow(1));

  for (const sr of data.stockReceipts) {
    for (const item of sr.items) {
      const prod = prodMap.get(item.product_id);
      const row = wsReceipts.addRow({
        receiptRef: sr.receipt_ref,
        receivedAt: new Date(sr.received_at),
        supplier: sr.supplier_name || '—',
        productName: item.product_name || prod?.name || item.product_id,
        qty: item.qty,
        unitCost: paisaToPkr(item.unit_cost_paisa),
        lineCost: paisaToPkr(item.line_cost_paisa),
        notes: sr.notes,
        syncStatus: sr.pending_sync ? 'PENDING SYNC' : 'SYNCED',
      });
      row.getCell('receivedAt').numFmt = 'yyyy-mm-dd hh:mm';
      row.getCell('qty').numFmt = QTY_NUM_FMT;
      row.getCell('unitCost').numFmt = PKR_NUM_FMT;
      row.getCell('lineCost').numFmt = PKR_NUM_FMT;
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
