import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type {
  AnalyticsData,
  Bill,
  BillItem,
  BillWithItems,
  BusinessSettings,
  Category,
  DiscountType,
  MovementType,
  PaymentMethod,
  PaymentStatus,
  Product,
  StockMovement,
  StockReceipt,
  StockReceiptItem,
  StockReceiptWithItems,
  SyncQueueItem,
  VoidRecord,
} from '../../shared/types.ts';
import { cleanLabel, productLabel } from '../../shared/productLabel.ts';
import { receiptVoidBlocker } from '../../shared/stockReceiptVoid.ts';
import { nextReceiptNumber, receiptDayPrefix } from '../../shared/receiptNumber.ts';
import { cleanCustomerName, cleanCustomerPhone, isUnpaid } from '../../shared/credit.ts';
import { computeInventoryOverview } from '../../shared/inventoryStatus.ts';

import { applyEdit, applyPayment, owedPaisa, type BillEdit, type BillPayment } from '../../shared/billMoney.ts';

function roundQty(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function generateReceiptNumber(db: Database.Database, isoDate: string): string {
  const rows = db
    .prepare('SELECT receipt_number FROM bills WHERE receipt_number LIKE ?')
    .all(`${receiptDayPrefix(isoDate)}%`) as { receipt_number: string }[];
  return nextReceiptNumber(isoDate, rows.map((r) => r.receipt_number));
}

function writeAudit(
  db: Database.Database,
  actor: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
  ipAddress = ''
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), actor, action, entityType, entityId, JSON.stringify(details), ipAddress, new Date().toISOString());
}

export function getSettings(db: Database.Database): BusinessSettings {
  return db.prepare('SELECT * FROM business_settings WHERE id = 1').get() as BusinessSettings;
}

/** Turn raw SQLite constraint failures into messages a shop owner can act on. */
export function friendlyError(err: unknown, fallback = 'Something went wrong.'): string {
  const msg = err instanceof Error ? err.message : '';
  if (!msg) return fallback;
  if (/UNIQUE constraint failed: products\.sku/i.test(msg)) return 'That SKU is already used by another item.';
  if (/UNIQUE constraint failed: products\.barcode/i.test(msg)) return 'That barcode is already assigned to another item.';
  if (/UNIQUE constraint failed: categories\.name/i.test(msg)) return 'A category with that name already exists.';
  if (/UNIQUE constraint failed/i.test(msg)) return 'That value already exists.';
  if (/FOREIGN KEY constraint failed/i.test(msg)) return 'A selected item or category no longer exists. Refresh and try again.';
  if (/CHECK constraint failed: payment_method/i.test(msg)) return 'Payment method must be cash, bank transfer or other.';
  if (/CHECK constraint failed: discount_type/i.test(msg)) return 'Discount type must be none, fixed or percent.';
  if (/CHECK constraint failed: receipt_paper_size/i.test(msg)) return 'Receipt paper size must be 58mm, 80mm or A4.';
  if (/constraint failed/i.test(msg)) return 'Some of the values entered are not allowed.';
  return msg;
}

const PAYMENT_METHODS = ['cash', 'bank_transfer', 'other'];
const DISCOUNT_TYPES = ['none', 'fixed', 'percent'];
const MAX_MONEY_PAISA = 100_000_000; // Rs 1,000,000 per unit is far beyond any real item
const MAX_QTY = 1_000_000;

export function updateSettings(
  db: Database.Database,
  patch: Partial<Omit<BusinessSettings, 'id' | 'updated_at'>>,
  actor = 'owner'
): BusinessSettings {
  const current = getSettings(db);
  const now = new Date().toISOString();
  const limit = (label: string, value: string | undefined, max: number) => {
    if (value !== undefined && value.trim().length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  };
  limit('Business name', patch.business_name, 80);
  limit('Address', patch.address, 200);
  limit('Phone number', patch.phone, 30);
  limit('Receipt footer', patch.receipt_footer, 200);
  if (patch.receipt_paper_size !== undefined && !['58mm', '80mm', 'a4'].includes(patch.receipt_paper_size)) {
    throw new Error('Receipt paper size must be 58mm, 80mm or A4.');
  }
  if (patch.default_low_stock_threshold !== undefined) {
    const t = Number(patch.default_low_stock_threshold);
    if (!Number.isFinite(t) || t < 0 || t > MAX_QTY) throw new Error('Default low-stock alert must be zero or more.');
  }
  const next: BusinessSettings = {
    id: 1,
    business_name: (patch.business_name ?? current.business_name).trim() || 'Jamal Frozen Food',
    address: (patch.address ?? current.address).trim(),
    phone: (patch.phone ?? current.phone).trim(),
    receipt_footer: (patch.receipt_footer ?? current.receipt_footer).trim(),
    receipt_paper_size: patch.receipt_paper_size ?? current.receipt_paper_size,
    currency: 'PKR',
    default_display_mode: patch.default_display_mode ?? current.default_display_mode,
    default_low_stock_threshold: Math.max(0, Number(patch.default_low_stock_threshold ?? current.default_low_stock_threshold)),
    allow_oversell: patch.allow_oversell !== undefined ? (patch.allow_oversell ? 1 : 0) : current.allow_oversell,
    updated_at: now,
  };

  db.prepare(
    `UPDATE business_settings SET
      business_name = ?, address = ?, phone = ?, receipt_footer = ?,
      receipt_paper_size = ?, currency = ?, default_display_mode = ?,
      default_low_stock_threshold = ?, allow_oversell = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    next.business_name,
    next.address,
    next.phone,
    next.receipt_footer,
    next.receipt_paper_size,
    next.currency,
    next.default_display_mode,
    next.default_low_stock_threshold,
    next.allow_oversell,
    next.updated_at
  );

  writeAudit(db, actor, 'UPDATE_SETTINGS', 'business_settings', '1', next as unknown as Record<string, unknown>);
  return next;
}

export function listCategories(db: Database.Database): Category[] {
  return db.prepare('SELECT * FROM categories ORDER BY is_active DESC, name ASC').all() as Category[];
}

export function upsertCategory(
  db: Database.Database,
  input: { id?: string; name: string; is_active?: number }
): Category {
  const name = input.name.trim();
  if (!name) throw new Error('Category name is required.');
  const now = new Date().toISOString();
  const id = input.id?.trim() || crypto.randomUUID();
  const isActive = input.is_active === 0 ? 0 : 1;

  const existingById = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Category | undefined;
  if (existingById) {
    if (isActive === 0) {
      const activeProducts = db
        .prepare('SELECT COUNT(*) as c FROM products WHERE category_id = ? AND is_active = 1')
        .get(id) as { c: number };
      if (activeProducts.c > 0) {
        throw new Error('Cannot deactivate a category that still has active products.');
      }
    }
    db.prepare('UPDATE categories SET name = ?, is_active = ?, updated_at = ? WHERE id = ?').run(
      name,
      isActive,
      now,
      id
    );
  } else {
    const duplicateName = db
      .prepare('SELECT * FROM categories WHERE LOWER(name) = LOWER(?)')
      .get(name) as Category | undefined;
    if (duplicateName) {
      return duplicateName;
    }
    db.prepare(
      'INSERT INTO categories (id, name, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, name, isActive, now, now);
  }

  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Category;
}

export function listProducts(db: Database.Database): Product[] {
  return db.prepare('SELECT * FROM products ORDER BY is_active DESC, name ASC').all() as Product[];
}

export interface UpsertProductInput {
  id?: string;
  name: string;
  sku: string;
  barcode?: string | null;
  category_id?: string | null;
  brand?: string;
  size_label?: string;
  description?: string;
  image_url?: string;
  display_mode?: 'image' | 'initials' | 'icon';
  icon_or_initials?: string;
  unit: string;
  purchase_cost_paisa: number;
  selling_price_paisa: number;
  current_qty: number;
  low_stock_threshold: number;
  opening_stock_qty?: number;
  is_active?: number;
  device_id?: string;
}

export function upsertProduct(db: Database.Database, input: UpsertProductInput): Product {
  const name = input.name.trim();
  const sku = input.sku.trim();
  const unit = input.unit.trim() || 'pcs';
  if (!name) throw new Error('Product name is required.');
  if (name.length > 120) throw new Error('Product name must be 120 characters or fewer.');
  if (!sku) throw new Error('Product SKU is required.');
  if (sku.length > 40) throw new Error('SKU must be 40 characters or fewer.');
  if (unit.length > 20) throw new Error('Unit must be 20 characters or fewer.');
  if (typeof input.current_qty !== 'number' || !Number.isFinite(input.current_qty) || input.current_qty < 0 || input.current_qty > MAX_QTY) {
    throw new Error('Opening stock must be zero or more.');
  }
  if (typeof input.low_stock_threshold !== 'number' || !Number.isFinite(input.low_stock_threshold) || input.low_stock_threshold < 0 || input.low_stock_threshold > MAX_QTY) {
    throw new Error('Low-stock alert must be zero or more.');
  }
  if (input.purchase_cost_paisa > MAX_MONEY_PAISA || input.selling_price_paisa > MAX_MONEY_PAISA) {
    throw new Error('Price is higher than the allowed maximum.');
  }
  if (input.purchase_cost_paisa < 0 || !Number.isInteger(input.purchase_cost_paisa)) {
    throw new Error('Purchase cost must be a non-negative integer in paisa.');
  }
  if (input.selling_price_paisa < 0 || !Number.isInteger(input.selling_price_paisa)) {
    throw new Error('Selling price must be a non-negative integer in paisa.');
  }

  const now = new Date().toISOString();
  const id = input.id?.trim() || crypto.randomUUID();
  const barcode = input.barcode?.trim() ? input.barcode.trim() : null;
  const categoryId = input.category_id?.trim() ? input.category_id.trim() : null;
  const initials =
    input.icon_or_initials?.trim() ||
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');

  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Product | undefined;

    // Brand: reuse the spelling already in the catalogue so "kolson" and "Kolson" never split into two brands.
    const rawBrand = cleanLabel(input.brand ?? existing?.brand);
    const knownBrand = rawBrand
      ? (db
          .prepare("SELECT brand FROM products WHERE brand != '' AND LOWER(brand) = LOWER(?) LIMIT 1")
          .get(rawBrand) as { brand: string } | undefined)
      : undefined;
    const brand = knownBrand?.brand ?? rawBrand;
    const sizeLabel = cleanLabel(input.size_label ?? existing?.size_label);

    // Block two items that are the same brand + name + size (only checked when that identity is new or changed).
    const identityChanged =
      !existing ||
      existing.name.toLowerCase() !== name.toLowerCase() ||
      (existing.brand ?? '').toLowerCase() !== brand.toLowerCase() ||
      (existing.size_label ?? '').toLowerCase() !== sizeLabel.toLowerCase();
    if (identityChanged && (brand || sizeLabel)) {
      const clash = db
        .prepare(
          `SELECT id FROM products
           WHERE id != ? AND LOWER(name) = LOWER(?) AND LOWER(brand) = LOWER(?) AND LOWER(size_label) = LOWER(?)`
        )
        .get(id, name, brand, sizeLabel);
      if (clash) {
        throw new Error(`"${productLabel({ name, brand, size_label: sizeLabel })}" already exists. Edit that item or pick a different size.`);
      }
    }

    if (existing) {
      db.prepare(
        `UPDATE products SET
          name = ?, sku = ?, barcode = ?, category_id = ?, brand = ?, size_label = ?, description = ?,
          image_url = ?, display_mode = ?, icon_or_initials = ?, unit = ?,
          purchase_cost_paisa = ?, selling_price_paisa = ?, low_stock_threshold = ?,
          is_active = ?, version = version + 1, updated_at = ?
         WHERE id = ?`
      ).run(
        name,
        sku,
        barcode,
        categoryId,
        brand,
        sizeLabel,
        input.description ?? existing.description,
        input.image_url ?? existing.image_url,
        input.display_mode ?? existing.display_mode,
        initials,
        unit,
        input.purchase_cost_paisa,
        input.selling_price_paisa,
        Math.max(0, Number(input.low_stock_threshold ?? existing.low_stock_threshold)),
        input.is_active !== undefined ? (input.is_active ? 1 : 0) : existing.is_active,
        now,
        id
      );

      writeAudit(db, 'owner', 'UPDATE_PRODUCT', 'products', id, {
        name,
        sku,
        purchase_cost_paisa: input.purchase_cost_paisa,
        selling_price_paisa: input.selling_price_paisa,
      });
    } else {
      const openingQty = roundQty(Number(input.opening_stock_qty ?? input.current_qty ?? 0));
      const currentQty = roundQty(Number(input.current_qty ?? openingQty));
      db.prepare(
        `INSERT INTO products (
          id, name, sku, barcode, category_id, brand, size_label, description, image_url, display_mode,
          icon_or_initials, unit, purchase_cost_paisa, selling_price_paisa,
          current_qty, low_stock_threshold, opening_stock_qty, is_active, version,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(
        id,
        name,
        sku,
        barcode,
        categoryId,
        brand,
        sizeLabel,
        input.description ?? '',
        input.image_url ?? '',
        input.display_mode ?? 'initials',
        initials,
        unit,
        input.purchase_cost_paisa,
        input.selling_price_paisa,
        currentQty,
        Math.max(0, Number(input.low_stock_threshold ?? 5)),
        openingQty,
        input.is_active === 0 ? 0 : 1,
        now,
        now
      );

      if (currentQty !== 0) {
        db.prepare(
          `INSERT INTO stock_movements (
            id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
          ) VALUES (?, ?, ?, ?, 'opening', 'product', ?, 'Opening stock', ?, ?)`
        ).run(
          crypto.randomUUID(),
          `opening-${id}`,
          id,
          currentQty,
          id,
          input.device_id ?? 'server',
          now
        );
      }

      writeAudit(db, 'owner', 'CREATE_PRODUCT', 'products', id, { name, brand, size_label: sizeLabel, sku, openingQty });
    }

    return db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Product;
  });

  return tx();
}

export type DeleteProductOutcome = 'deleted' | 'archived';

/**
 * Delete an item. Items that were never sold or received are erased completely (with their
 * opening/adjustment stock history). Items that appear on any bill or stock receipt cannot be erased
 * without corrupting receipts and reports, so they are archived instead (hidden from selling,
 * kept under "Archived"). Safe to replay: deleting an already-deleted item is a no-op.
 */
export function deleteProduct(
  db: Database.Database,
  productId: string,
  actor = 'owner'
): { outcome: DeleteProductOutcome; product_id: string } {
  const tx = db.transaction((): { outcome: DeleteProductOutcome; product_id: string } => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Product | undefined;
    if (!product) return { outcome: 'deleted', product_id: productId };

    const used =
      (db.prepare('SELECT COUNT(*) as c FROM bill_items WHERE product_id = ?').get(productId) as { c: number }).c +
      (db.prepare('SELECT COUNT(*) as c FROM stock_receipt_items WHERE product_id = ?').get(productId) as { c: number }).c;

    const details = { name: product.name, brand: product.brand, size_label: product.size_label, sku: product.sku, qty: product.current_qty };

    if (used > 0) {
      db.prepare('UPDATE products SET is_active = 0, version = version + 1, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        productId
      );
      writeAudit(db, actor, 'ARCHIVE_PRODUCT', 'products', productId, details);
      return { outcome: 'archived', product_id: productId };
    }

    db.prepare('DELETE FROM stock_movements WHERE product_id = ?').run(productId);
    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    writeAudit(db, actor, 'DELETE_PRODUCT', 'products', productId, details);
    return { outcome: 'deleted', product_id: productId };
  });
  return tx();
}

export interface CompleteBillInput {
  id?: string;
  client_tx_id: string;
  receipt_number?: string;
  items: Array<{
    product_id: string;
    qty: number;
    unit_price_paisa?: number;
  }>;
  discount_type: DiscountType;
  discount_value: number;
  payment_method: PaymentMethod;
  /** 'unpaid' records a credit sale. Defaults to 'paid'. */
  payment_status?: PaymentStatus;
  customer_name?: string;
  customer_phone?: string;
  device_id?: string;
  created_at?: string;
  allow_offline_oversell?: boolean;
}

export function completeBill(
  db: Database.Database,
  input: CompleteBillInput
): { bill: BillWithItems; duplicate: boolean; conflicts: string[] } {
  if (!input.client_tx_id) throw new Error('client_tx_id is required.');
  if (!input.items || input.items.length === 0) {
    throw new Error('Bill must contain at least one line item.');
  }

  const existingBill = db
    .prepare('SELECT * FROM bills WHERE client_tx_id = ?')
    .get(input.client_tx_id) as Bill | undefined;

  if (existingBill) {
    const items = db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').all(existingBill.id) as BillItem[];
    return {
      bill: { ...existingBill, items },
      duplicate: true,
      conflicts: [],
    };
  }

  if (!PAYMENT_METHODS.includes(input.payment_method)) {
    throw new Error('Payment method must be cash, bank transfer or other.');
  }
  const paymentStatus: PaymentStatus = input.payment_status === 'unpaid' ? 'unpaid' : 'paid';
  const customerName = cleanCustomerName(input.customer_name);
  const customerPhone = cleanCustomerPhone(input.customer_phone);
  if (paymentStatus === 'unpaid' && !customerName) {
    throw new Error('A customer name is required when a bill is left unpaid.');
  }
  if (input.discount_type !== undefined && !DISCOUNT_TYPES.includes(input.discount_type)) {
    throw new Error('Discount type must be none, fixed or percent.');
  }

  const settings = getSettings(db);
  const now = input.created_at || new Date().toISOString();
  const billId = input.id?.trim() || crypto.randomUUID();
  const deviceId = input.device_id || 'server';
  const conflicts: string[] = [];

  const tx = db.transaction(() => {
    const receiptNumber =
      input.receipt_number && !db.prepare('SELECT 1 FROM bills WHERE receipt_number = ?').get(input.receipt_number)
        ? input.receipt_number
        : generateReceiptNumber(db, now);

    let subtotalPaisa = 0;
    const preparedItems: BillItem[] = [];
    // Stock is deducted after this loop, so lines for the same product must be counted together.
    const reservedQty = new Map<string, number>();

    for (const line of input.items) {
      const qty = roundQty(Number(line.qty));
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('Line item quantity must be greater than zero.');
      }

      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(line.product_id) as Product | undefined;
      if (!product) {
        throw new Error(`Product ${line.product_id} not found.`);
      }

      const alreadyInBill = reservedQty.get(product.id) ?? 0;
      reservedQty.set(product.id, roundQty(alreadyInBill + qty));
      const newQty = roundQty(product.current_qty - alreadyInBill - qty);
      if (newQty < 0 && !settings.allow_oversell) {
        if (input.allow_offline_oversell) {
          conflicts.push(
            `Stock discrepancy for ${product.name} (${product.sku}): sold ${qty} ${product.unit}, available was ${product.current_qty} ${product.unit}, resulting in ${newQty} ${product.unit}.`
          );
        } else {
          throw new Error(
            `Insufficient stock for ${product.name}: requested ${roundQty(alreadyInBill + qty)} ${product.unit}, available ${product.current_qty} ${product.unit}.`
          );
        }
      }

      const unitPricePaisa =
        line.unit_price_paisa !== undefined && Number.isInteger(line.unit_price_paisa) && line.unit_price_paisa >= 0
          ? line.unit_price_paisa
          : product.selling_price_paisa;
      const unitCostPaisa = product.purchase_cost_paisa;
      const lineTotalPaisa = Math.round(unitPricePaisa * qty);
      const lineCostPaisa = Math.round(unitCostPaisa * qty);

      subtotalPaisa += lineTotalPaisa;
      preparedItems.push({
        id: crypto.randomUUID(),
        bill_id: billId,
        product_id: product.id,
        product_name_snapshot: productLabel(product),
        unit_snapshot: product.unit,
        qty,
        unit_price_paisa: unitPricePaisa,
        unit_cost_paisa: unitCostPaisa,
        line_total_paisa: lineTotalPaisa,
        line_cost_paisa: lineCostPaisa,
      });
    }

    let discountPaisa = 0;
    const discountValue = Number(input.discount_value || 0);
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      throw new Error('Discount value cannot be negative.');
    }

    if (input.discount_type === 'fixed') {
      discountPaisa = Math.round(discountValue * 100);
    } else if (input.discount_type === 'percent') {
      if (discountValue > 100) throw new Error('Percentage discount cannot exceed 100%.');
      discountPaisa = Math.round((subtotalPaisa * discountValue) / 100);
    }

    if (discountPaisa > subtotalPaisa) {
      discountPaisa = subtotalPaisa;
    }

    const totalPaisa = Math.max(0, subtotalPaisa - discountPaisa);

    db.prepare(
      `INSERT INTO bills (
        id, receipt_number, client_tx_id, subtotal_paisa, discount_type,
        discount_value, discount_paisa, total_paisa, payment_method,
        payment_status, customer_name, customer_phone, paid_at,
        status, device_id, created_at, voided_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, NULL)`
    ).run(
      billId,
      receiptNumber,
      input.client_tx_id,
      subtotalPaisa,
      input.discount_type || 'none',
      discountValue,
      discountPaisa,
      totalPaisa,
      // While unpaid the real method is not known yet; 'other' is a placeholder (see migration 0003).
      paymentStatus === 'unpaid' ? 'other' : input.payment_method,
      paymentStatus,
      customerName || null,
      customerPhone || null,
      paymentStatus === 'paid' ? now : null,
      deviceId,
      now
    );

    const insertItem = db.prepare(
      `INSERT INTO bill_items (
        id, bill_id, product_id, product_name_snapshot, unit_snapshot,
        qty, unit_price_paisa, unit_cost_paisa, line_total_paisa, line_cost_paisa
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateProductQty = db.prepare(
      'UPDATE products SET current_qty = ROUND(current_qty - ?, 3), version = version + 1, updated_at = ? WHERE id = ?'
    );
    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
      ) VALUES (?, ?, ?, ?, 'sale', 'bill', ?, ?, ?, ?)`
    );

    for (const item of preparedItems) {
      insertItem.run(
        item.id,
        item.bill_id,
        item.product_id,
        item.product_name_snapshot,
        item.unit_snapshot,
        item.qty,
        item.unit_price_paisa,
        item.unit_cost_paisa,
        item.line_total_paisa,
        item.line_cost_paisa
      );
      updateProductQty.run(item.qty, now, item.product_id);
      insertMovement.run(
        crypto.randomUUID(),
        `${input.client_tx_id}:${item.id}`,
        item.product_id,
        -item.qty,
        billId,
        `Sale ${receiptNumber}`,
        deviceId,
        now
      );
    }

    const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as Bill;
    return {
      bill: { ...bill, items: preparedItems },
      duplicate: false,
      conflicts,
    };
  });

  return tx();
}

function readBill(db: Database.Database, billId: string): BillWithItems {
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as Bill | undefined;
  if (!bill) throw new Error('Bill not found.');
  return { ...bill, items: db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').all(billId) as BillItem[] };
}

function saveMoney(db: Database.Database, b: Bill): void {
  db.prepare(
    'UPDATE bills SET payment_status = ?, payment_method = ?, paid_at = ?, paid_paisa = ?, payments_json = ? WHERE id = ?'
  ).run(b.payment_status, b.payment_method, b.paid_at ?? null, b.paid_paisa ?? 0, b.payments_json ?? '[]', b.id);
}

export function payBill(db: Database.Database, billId: string, payment: BillPayment, deviceId: string): BillWithItems {
  if (!PAYMENT_METHODS.includes(payment.method)) {
    throw new Error('Choose how the customer paid: cash, bank transfer or other.');
  }
  return db.transaction(() => {
    const bill = readBill(db, billId);
    const next = applyPayment(bill, payment);
    if (next === bill) return bill;
    saveMoney(db, next);
    writeAudit(db, 'owner', 'PAY_BILL', 'bills', billId, { ...payment, device_id: deviceId });
    return readBill(db, billId);
  })();
}

/** Pays whatever is still owed. Settling twice (a retried sync) is harmless. */
export function settleBill(
  db: Database.Database,
  billId: string,
  method: PaymentMethod,
  paidAt: string | undefined,
  deviceId: string
): { bill: BillWithItems; alreadyPaid: boolean } {
  if (!PAYMENT_METHODS.includes(method)) {
    throw new Error('Choose how the customer paid: cash, bank transfer or other.');
  }
  const bill = readBill(db, billId);
  if (bill.status === 'voided') throw new Error('A voided bill cannot be marked as paid.');
  if (bill.payment_status !== 'unpaid') return { bill, alreadyPaid: true };
  const payment = { id: crypto.randomUUID(), amount_paisa: owedPaisa(bill), method, paid_at: paidAt || new Date().toISOString() };
  return { bill: payBill(db, billId, payment, deviceId), alreadyPaid: false };
}

export function editBill(db: Database.Database, billId: string, edit: BillEdit, deviceId: string): BillWithItems {
  return db.transaction(() => {
    const before = readBill(db, billId);
    if (before.last_edit_id === edit.edit_id) return before;
    const products = new Map((db.prepare('SELECT * FROM products').all() as Product[]).map((p) => [p.id, p]));
    const { bill, stock } = applyEdit(before, edit, products);

    db.prepare(
      `UPDATE bills SET subtotal_paisa = ?, discount_type = ?, discount_value = ?, discount_paisa = ?, total_paisa = ?,
        customer_name = ?, customer_phone = ?, revision = ?, last_edit_id = ?, created_at = ? WHERE id = ?`
    ).run(bill.subtotal_paisa, bill.discount_type, bill.discount_value, bill.discount_paisa, bill.total_paisa,
      bill.customer_name, bill.customer_phone, bill.revision, edit.edit_id, bill.created_at, billId);
    saveMoney(db, bill);

    db.prepare('DELETE FROM bill_items WHERE bill_id = ?').run(billId);
    const insert = db.prepare(
      `INSERT INTO bill_items (id, bill_id, product_id, product_name_snapshot, unit_snapshot, qty,
        unit_price_paisa, unit_cost_paisa, line_total_paisa, line_cost_paisa) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const i of bill.items) {
      insert.run(i.id, billId, i.product_id, i.product_name_snapshot, i.unit_snapshot, i.qty,
        i.unit_price_paisa, i.unit_cost_paisa, i.line_total_paisa, i.line_cost_paisa);
    }

    for (const s of stock) {
      db.prepare('UPDATE products SET current_qty = ROUND(current_qty - ?, 3), version = version + 1, updated_at = ? WHERE id = ?')
        .run(s.delta, edit.edited_at, s.product_id);
      db.prepare(
        `INSERT INTO stock_movements (id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at)
         VALUES (?, ?, ?, ?, 'correction', 'bill_edit', ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), `${edit.edit_id}:${s.product_id}`, s.product_id, -s.delta, billId,
        `Bill edited (${bill.receipt_number})`, deviceId, edit.edited_at);
    }
    writeAudit(db, 'owner', 'EDIT_BILL', 'bills', billId, { before, after: bill, device_id: deviceId });
    return readBill(db, billId);
  })();
}

export function voidBill(
  db: Database.Database,
  billId: string,
  reason: string,
  deviceId = 'server'
): { bill: BillWithItems; alreadyVoided: boolean } {
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('A void reason is required.');
  }

  const tx = db.transaction(() => {
    const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as Bill | undefined;
    if (!bill) throw new Error('Bill not found.');

    const items = db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').all(billId) as BillItem[];

    if (bill.status === 'voided') {
      const voidRec = db.prepare('SELECT * FROM void_records WHERE bill_id = ?').get(billId) as VoidRecord | undefined;
      return {
        bill: { ...bill, items, void_record: voidRec ?? null },
        alreadyVoided: true,
      };
    }

    const now = new Date().toISOString();
    const txId = `void-${billId}`;

    db.prepare("UPDATE bills SET status = 'voided', voided_at = ? WHERE id = ?").run(now, billId);

    const voidRecord: VoidRecord = {
      id: crypto.randomUUID(),
      bill_id: billId,
      tx_id: txId,
      reason: cleanReason,
      voided_by: 'owner',
      created_at: now,
    };
    db.prepare(
      'INSERT INTO void_records (id, bill_id, tx_id, reason, voided_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      voidRecord.id,
      voidRecord.bill_id,
      voidRecord.tx_id,
      voidRecord.reason,
      voidRecord.voided_by,
      voidRecord.created_at
    );

    const restoreQty = db.prepare(
      'UPDATE products SET current_qty = ROUND(current_qty + ?, 3), version = version + 1, updated_at = ? WHERE id = ?'
    );
    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
      ) VALUES (?, ?, ?, ?, 'void_reversal', 'bill', ?, ?, ?, ?)`
    );

    for (const item of items) {
      restoreQty.run(item.qty, now, item.product_id);
      insertMovement.run(
        crypto.randomUUID(),
        `${txId}:${item.id}`,
        item.product_id,
        item.qty,
        billId,
        `Void reversal (${bill.receipt_number}): ${cleanReason}`,
        deviceId,
        now
      );
    }

    writeAudit(db, 'owner', 'VOID_BILL', 'bills', billId, {
      receipt_number: bill.receipt_number,
      reason: cleanReason,
    });

    const updatedBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as Bill;
    return {
      bill: { ...updatedBill, items, void_record: voidRecord },
      alreadyVoided: false,
    };
  });

  return tx();
}

export interface ReceiveStockInput {
  id?: string;
  client_tx_id: string;
  supplier_name?: string;
  received_at?: string;
  notes?: string;
  device_id?: string;
  items: Array<{
    product_id: string;
    qty: number;
    unit_cost_paisa: number;
  }>;
}

export function receiveStock(
  db: Database.Database,
  input: ReceiveStockInput
): { receipt: StockReceiptWithItems; duplicate: boolean } {
  if (!input.client_tx_id) throw new Error('client_tx_id is required.');
  if (!input.items || input.items.length === 0) {
    throw new Error('At least one product is required on a stock receipt.');
  }

  const existing = db
    .prepare('SELECT * FROM stock_receipts WHERE client_tx_id = ?')
    .get(input.client_tx_id) as StockReceipt | undefined;

  if (existing) {
    const items = db
      .prepare('SELECT * FROM stock_receipt_items WHERE stock_receipt_id = ?')
      .all(existing.id) as StockReceiptItem[];
    return { receipt: { ...existing, items }, duplicate: true };
  }

  const tx = db.transaction(() => {
    const now = new Date().toISOString();
    const receivedAt = input.received_at || now;
    const receiptId = input.id?.trim() || crypto.randomUUID();
    const receiptRef = `SR-${receivedAt.slice(0, 10).replace(/-/g, '')}-${receiptId.slice(0, 4).toUpperCase()}`;
    const deviceId = input.device_id || 'server';

    let totalCostPaisa = 0;
    const preparedItems: StockReceiptItem[] = [];

    for (const line of input.items) {
      const qty = roundQty(Number(line.qty));
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('Incoming stock quantity must be greater than zero.');
      }
      if (!Number.isInteger(line.unit_cost_paisa) || line.unit_cost_paisa < 0) {
        throw new Error('Purchase cost must be a non-negative integer in paisa.');
      }
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(line.product_id) as Product | undefined;
      if (!product) {
        throw new Error(`Product ${line.product_id} not found.`);
      }
      const lineCostPaisa = Math.round(line.unit_cost_paisa * qty);
      totalCostPaisa += lineCostPaisa;
      preparedItems.push({
        id: crypto.randomUUID(),
        stock_receipt_id: receiptId,
        product_id: product.id,
        qty,
        unit_cost_paisa: line.unit_cost_paisa,
        line_cost_paisa: lineCostPaisa,
      });
    }

    db.prepare(
      `INSERT INTO stock_receipts (
        id, client_tx_id, receipt_ref, supplier_name, received_at, notes, total_cost_paisa, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      receiptId,
      input.client_tx_id,
      receiptRef,
      (input.supplier_name || '').trim(),
      receivedAt,
      (input.notes || '').trim(),
      totalCostPaisa,
      now
    );

    const insertItem = db.prepare(
      `INSERT INTO stock_receipt_items (
        id, stock_receipt_id, product_id, qty, unit_cost_paisa, line_cost_paisa
      ) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const updateProduct = db.prepare(
      `UPDATE products SET
        current_qty = ROUND(current_qty + ?, 3),
        purchase_cost_paisa = ?,
        version = version + 1,
        updated_at = ?
       WHERE id = ?`
    );
    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
      ) VALUES (?, ?, ?, ?, 'stock_receipt', 'stock_receipt', ?, ?, ?, ?)`
    );

    for (const item of preparedItems) {
      insertItem.run(item.id, item.stock_receipt_id, item.product_id, item.qty, item.unit_cost_paisa, item.line_cost_paisa);
      updateProduct.run(item.qty, item.unit_cost_paisa, now, item.product_id);
      insertMovement.run(
        crypto.randomUUID(),
        `${input.client_tx_id}:${item.id}`,
        item.product_id,
        item.qty,
        receiptId,
        `Incoming stock${input.supplier_name ? ` from ${input.supplier_name.trim()}` : ''} (${receiptRef})`,
        deviceId,
        receivedAt
      );
    }

    const receipt = db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(receiptId) as StockReceipt;
    return {
      receipt: { ...receipt, items: preparedItems },
      duplicate: false,
    };
  });

  return tx();
}

export function voidStockReceipt(
  db: Database.Database,
  receiptId: string,
  reason: string,
  deviceId = 'server'
): { receipt: StockReceiptWithItems; alreadyVoided: boolean } {
  const cleanReason = reason.trim();
  if (!cleanReason) throw new Error('A reason is required to cancel a stock receipt.');

  const tx = db.transaction(() => {
    const receipt = db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(receiptId) as StockReceipt | undefined;
    if (!receipt) throw new Error('Stock receipt not found.');
    const items = db
      .prepare('SELECT * FROM stock_receipt_items WHERE stock_receipt_id = ?')
      .all(receiptId) as StockReceiptItem[];
    if (receipt.voided_at) return { receipt: { ...receipt, items }, alreadyVoided: true };

    const lines = items.map((item) => {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id) as Product | undefined;
      return {
        label: product ? productLabel(product) : item.product_id,
        unit: product?.unit ?? '',
        received: item.qty,
        onHand: product?.current_qty ?? 0,
      };
    });
    const blocker = receiptVoidBlocker(lines);
    if (blocker) throw new Error(blocker);

    const now = new Date().toISOString();
    const txId = `void-receipt-${receiptId}`;
    db.prepare('UPDATE stock_receipts SET voided_at = ?, void_reason = ? WHERE id = ?').run(now, cleanReason, receiptId);
    for (const item of items) {
      db.prepare('UPDATE products SET current_qty = ROUND(current_qty - ?, 3), version = version + 1, updated_at = ? WHERE id = ?').run(
        item.qty,
        now,
        item.product_id
      );
      db.prepare(
        `INSERT INTO stock_movements (
          id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
        ) VALUES (?, ?, ?, ?, 'void_reversal', 'stock_receipt', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        `${txId}:${item.id}`,
        item.product_id,
        -item.qty,
        receiptId,
        `Cancelled stock receipt (${receipt.receipt_ref}): ${cleanReason}`,
        deviceId,
        now
      );
    }
    writeAudit(db, 'owner', 'VOID_STOCK_RECEIPT', 'stock_receipts', receiptId, {
      receipt_ref: receipt.receipt_ref,
      reason: cleanReason,
    });
    return { receipt: { ...receipt, voided_at: now, void_reason: cleanReason, items }, alreadyVoided: false };
  });
  return tx();
}

export interface AdjustStockInput {
  client_tx_id: string;
  product_id: string;
  qty_change: number;
  movement_type: Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>;
  reason: string;
  device_id?: string;
  created_at?: string;
}

export function adjustStock(
  db: Database.Database,
  input: AdjustStockInput
): { movement: StockMovement; product: Product; duplicate: boolean } {
  const reason = input.reason.trim();
  if (!reason) throw new Error('A reason is required for stock adjustments.');
  const qtyChange = roundQty(Number(input.qty_change));
  if (!Number.isFinite(qtyChange) || qtyChange === 0) {
    throw new Error('Quantity change must be non-zero.');
  }

  const existingMove = db
    .prepare('SELECT * FROM stock_movements WHERE tx_id = ?')
    .get(input.client_tx_id) as StockMovement | undefined;

  if (existingMove) {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(existingMove.product_id) as Product;
    return { movement: existingMove, product, duplicate: true };
  }

  const tx = db.transaction(() => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(input.product_id) as Product | undefined;
    if (!product) throw new Error('Product not found.');

    const now = input.created_at || new Date().toISOString();
    const movementId = crypto.randomUUID();
    const deviceId = input.device_id || 'server';

    db.prepare(
      'UPDATE products SET current_qty = ROUND(current_qty + ?, 3), version = version + 1, updated_at = ? WHERE id = ?'
    ).run(qtyChange, now, product.id);

    db.prepare(
      `INSERT INTO stock_movements (
        id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
      ) VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`
    ).run(movementId, input.client_tx_id, product.id, qtyChange, input.movement_type, movementId, reason, deviceId, now);

    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(product.id) as Product;
    const movement = db.prepare('SELECT * FROM stock_movements WHERE id = ?').get(movementId) as StockMovement;
    return { movement, product: updatedProduct, duplicate: false };
  });

  return tx();
}

export function listBillsWithItems(db: Database.Database, limit = 500): BillWithItems[] {
  const bills = db.prepare('SELECT * FROM bills ORDER BY created_at DESC LIMIT ?').all(limit) as Bill[];
  const getItems = db.prepare('SELECT * FROM bill_items WHERE bill_id = ?');
  const getVoid = db.prepare('SELECT * FROM void_records WHERE bill_id = ?');

  return bills.map((b) => ({
    ...b,
    items: getItems.all(b.id) as BillItem[],
    void_record: (getVoid.get(b.id) as VoidRecord | undefined) ?? null,
  }));
}

export function listStockMovements(db: Database.Database, productId?: string, limit = 500): StockMovement[] {
  const rows = (
    productId
      ? db
          .prepare(
            `SELECT m.*, p.name as product_name, p.brand as product_brand, p.size_label as product_size, p.unit as unit
             FROM stock_movements m
             JOIN products p ON p.id = m.product_id
             WHERE m.product_id = ?
             ORDER BY m.created_at DESC
             LIMIT ?`
          )
          .all(productId, limit)
      : db
          .prepare(
            `SELECT m.*, p.name as product_name, p.brand as product_brand, p.size_label as product_size, p.unit as unit
             FROM stock_movements m
             JOIN products p ON p.id = m.product_id
             ORDER BY m.created_at DESC
             LIMIT ?`
          )
          .all(limit)
  ) as Array<StockMovement & { product_brand: string; product_size: string }>;

  return rows.map(({ product_brand, product_size, ...m }) => ({
    ...m,
    product_name: productLabel({ name: m.product_name ?? '', brand: product_brand, size_label: product_size }),
  }));
}

export function listStockReceipts(db: Database.Database, limit = 200): StockReceiptWithItems[] {
  const receipts = db
    .prepare('SELECT * FROM stock_receipts ORDER BY received_at DESC LIMIT ?')
    .all(limit) as StockReceipt[];
  const getItems = db.prepare(
    `SELECT sri.*, p.name as product_name, p.brand as product_brand, p.size_label as product_size, p.unit as unit
     FROM stock_receipt_items sri
     JOIN products p ON p.id = sri.product_id
     WHERE sri.stock_receipt_id = ?`
  );
  return receipts.map((r) => ({
    ...r,
    items: (
      getItems.all(r.id) as Array<
        StockReceiptItem & { product_name?: string; product_brand?: string; product_size?: string; unit?: string }
      >
    ).map(({ product_brand, product_size, ...item }) => ({
      ...item,
      product_name: productLabel({ name: item.product_name ?? '', brand: product_brand, size_label: product_size }),
    })),
  }));
}

export interface SyncPushResultItem {
  client_tx_id: string;
  status: 'applied' | 'duplicate_ignored' | 'conflict_flagged' | 'failed';
  conflict_details?: string;
  error?: string;
}

export function processSyncBatch(
  db: Database.Database,
  operations: SyncQueueItem[]
): { results: SyncPushResultItem[]; conflicts: Array<{ client_tx_id: string; details: string }> } {
  const results: SyncPushResultItem[] = [];
  const conflicts: Array<{ client_tx_id: string; details: string }> = [];

  for (const op of operations) {
    const existingSync = db
      .prepare('SELECT * FROM synchronization_records WHERE client_tx_id = ?')
      .get(op.client_tx_id) as { status: string; conflict_details: string } | undefined;

    if (existingSync && existingSync.status !== 'failed') {
      results.push({
        client_tx_id: op.client_tx_id,
        status: 'duplicate_ignored',
      });
      continue;
    }

    const payloadHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(op.payload))
      .digest('hex')
      .slice(0, 16);
    const now = new Date().toISOString();

    try {
      let conflictMessages: string[] = [];

      // Check expected_versions for multi-device stock conflict detection
      if (op.expected_versions) {
        for (const [productId, expectedVer] of Object.entries(op.expected_versions)) {
          const prod = db
            .prepare('SELECT id, name, sku, version, current_qty FROM products WHERE id = ?')
            .get(productId) as
            | { id: string; name: string; sku: string; version: number; current_qty: number }
            | undefined;
          if (prod && prod.version !== expectedVer) {
            conflictMessages.push(
              `${prod.name} (${prod.sku}) was modified on another device (local v${expectedVer}, server v${prod.version}, server qty ${prod.current_qty}).`
            );
          }
        }
      }

      if (op.operation_type === 'UPSERT_CATEGORY') {
        upsertCategory(db, op.payload as { id?: string; name: string; is_active?: number });
      } else if (op.operation_type === 'UPSERT_PRODUCT') {
        upsertProduct(db, op.payload as unknown as UpsertProductInput);
      } else if (op.operation_type === 'DELETE_PRODUCT') {
        deleteProduct(db, String((op.payload as { id?: string }).id || ''));
      } else if (op.operation_type === 'COMPLETE_BILL') {
        const res = completeBill(db, {
          ...(op.payload as unknown as CompleteBillInput),
          client_tx_id: op.client_tx_id,
          device_id: op.device_id,
          allow_offline_oversell: true,
        });
        conflictMessages = conflictMessages.concat(res.conflicts);
      } else if (op.operation_type === 'VOID_BILL') {
        const p = op.payload as { bill_id: string; reason: string };
        voidBill(db, p.bill_id, p.reason, op.device_id);
      } else if (op.operation_type === 'SETTLE_BILL') {
        const p = op.payload as { bill_id: string; payment_method: PaymentMethod; paid_at?: string };
        settleBill(db, p.bill_id, p.payment_method, p.paid_at, op.device_id);
      } else if (op.operation_type === 'PAY_BILL') {
        const p = op.payload as { bill_id: string; payment: BillPayment };
        payBill(db, p.bill_id, p.payment, op.device_id);
      } else if (op.operation_type === 'EDIT_BILL') {
        const p = op.payload as { bill_id: string; edit: BillEdit };
        editBill(db, p.bill_id, p.edit, op.device_id);
      } else if (op.operation_type === 'RECEIVE_STOCK') {
        receiveStock(db, {
          ...(op.payload as unknown as ReceiveStockInput),
          client_tx_id: op.client_tx_id,
          device_id: op.device_id,
        });
      } else if (op.operation_type === 'VOID_STOCK_RECEIPT') {
        const p = op.payload as { receipt_id: string; reason: string };
        voidStockReceipt(db, p.receipt_id, p.reason, op.device_id);
      } else if (op.operation_type === 'ADJUST_STOCK') {
        adjustStock(db, {
          ...(op.payload as unknown as AdjustStockInput),
          client_tx_id: op.client_tx_id,
          device_id: op.device_id,
        });
      } else if (op.operation_type === 'UPDATE_SETTINGS') {
        updateSettings(db, op.payload as Partial<BusinessSettings>);
      } else {
        throw new Error(`Unsupported sync operation: ${op.operation_type}`);
      }

      const hasConflict = conflictMessages.length > 0;
      const status = hasConflict ? 'conflict_flagged' : 'applied';
      const conflictDetails = conflictMessages.join(' | ');

      db.prepare(
        `INSERT INTO synchronization_records (
          id, client_tx_id, device_id, operation_type, status, payload_hash, conflict_detected, conflict_details, processed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(client_tx_id) DO UPDATE SET
          status = excluded.status,
          conflict_detected = excluded.conflict_detected,
          conflict_details = excluded.conflict_details,
          processed_at = excluded.processed_at`
      ).run(
        crypto.randomUUID(),
        op.client_tx_id,
        op.device_id,
        op.operation_type,
        status,
        payloadHash,
        hasConflict ? 1 : 0,
        conflictDetails,
        now
      );

      if (hasConflict) {
        conflicts.push({ client_tx_id: op.client_tx_id, details: conflictDetails });
      }

      results.push({
        client_tx_id: op.client_tx_id,
        status,
        conflict_details: conflictDetails || undefined,
      });
    } catch (err) {
      const msg = friendlyError(err, 'Unknown sync error');
      db.prepare(
        `INSERT INTO synchronization_records (
          id, client_tx_id, device_id, operation_type, status, payload_hash, conflict_detected, conflict_details, processed_at
        ) VALUES (?, ?, ?, ?, 'failed', ?, 0, ?, ?)
        ON CONFLICT(client_tx_id) DO UPDATE SET
          status = 'failed',
          conflict_details = excluded.conflict_details,
          processed_at = excluded.processed_at`
      ).run(crypto.randomUUID(), op.client_tx_id, op.device_id, op.operation_type, payloadHash, msg, now);

      results.push({
        client_tx_id: op.client_tx_id,
        status: 'failed',
        error: msg,
      });
    }
  }

  return { results, conflicts };
}

export function getAnalytics(db: Database.Database, startIso: string, endIso: string): AnalyticsData {
  const completedBills = db
    .prepare(
      `SELECT * FROM bills
       WHERE created_at >= ? AND created_at <= ? AND status = 'completed'
       ORDER BY created_at ASC`
    )
    .all(startIso, endIso) as Bill[];

  const voidedCountRow = db
    .prepare(
      `SELECT COUNT(*) as c FROM bills
       WHERE created_at >= ? AND created_at <= ? AND status = 'voided'`
    )
    .get(startIso, endIso) as { c: number };

  const billItemsRows = db
    .prepare(
      `SELECT bi.*, b.created_at as bill_created_at, b.discount_paisa, b.subtotal_paisa,
              p.category_id, COALESCE(c.name, 'Uncategorized') as category_name
       FROM bill_items bi
       JOIN bills b ON b.id = bi.bill_id
       LEFT JOIN products p ON p.id = bi.product_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE b.created_at >= ? AND b.created_at <= ? AND b.status = 'completed'`
    )
    .all(startIso, endIso) as Array<
    BillItem & {
      bill_created_at: string;
      discount_paisa: number;
      subtotal_paisa: number;
      category_id: string | null;
      category_name: string;
    }
  >;

  let totalSalesPaisa = 0;
  let discountsPaisa = 0;
  const dailySalesMap = new Map<string, { salesPaisa: number; bills: number; cogsPaisa: number }>();

  for (const b of completedBills) {
    totalSalesPaisa += b.total_paisa;
    discountsPaisa += b.discount_paisa;
    const day = b.created_at.slice(0, 10);
    const entry = dailySalesMap.get(day) ?? { salesPaisa: 0, bills: 0, cogsPaisa: 0 };
    entry.salesPaisa += b.total_paisa;
    entry.bills += 1;
    dailySalesMap.set(day, entry);
  }

  let itemsSoldQty = 0;
  let cogsPaisa = 0;
  const productPerfMap = new Map<
    string,
    { productId: string; productName: string; unit: string; qtySold: number; revenuePaisa: number; costPaisa: number }
  >();
  const categoryPerfMap = new Map<string, { categoryId: string; categoryName: string; qtySold: number; revenuePaisa: number }>();

  for (const item of billItemsRows) {
    itemsSoldQty = roundQty(itemsSoldQty + item.qty);
    cogsPaisa += item.line_cost_paisa;

    const day = item.bill_created_at.slice(0, 10);
    const dayEntry = dailySalesMap.get(day) ?? { salesPaisa: 0, bills: 0, cogsPaisa: 0 };
    dayEntry.cogsPaisa += item.line_cost_paisa;
    dailySalesMap.set(day, dayEntry);

    const pEntry = productPerfMap.get(item.product_id) ?? {
      productId: item.product_id,
      productName: item.product_name_snapshot,
      unit: item.unit_snapshot,
      qtySold: 0,
      revenuePaisa: 0,
      costPaisa: 0,
    };
    pEntry.qtySold = roundQty(pEntry.qtySold + item.qty);
    pEntry.revenuePaisa += item.line_total_paisa;
    pEntry.costPaisa += item.line_cost_paisa;
    productPerfMap.set(item.product_id, pEntry);

    const catKey = item.category_id ?? 'uncategorized';
    const cEntry = categoryPerfMap.get(catKey) ?? {
      categoryId: catKey,
      categoryName: item.category_name,
      qtySold: 0,
      revenuePaisa: 0,
    };
    cEntry.qtySold = roundQty(cEntry.qtySold + item.qty);
    cEntry.revenuePaisa += item.line_total_paisa;
    categoryPerfMap.set(catKey, cEntry);
  }

  const grossProfitPaisa = totalSalesPaisa - cogsPaisa;
  const grossMarginPercent = totalSalesPaisa > 0 ? Math.round((grossProfitPaisa / totalSalesPaisa) * 1000) / 10 : 0;

  const sortedDays = Array.from(dailySalesMap.entries()).sort(([a], [b]) => a.localeCompare(b));

  const inventoryOverview = computeInventoryOverview(listProducts(db));

  return {
    range: { start: startIso, end: endIso },
    salesOverview: {
      totalSalesPaisa,
      unpaidPaisa: completedBills.filter(isUnpaid).reduce((sum, b) => sum + owedPaisa(b), 0),
      unpaidCount: completedBills.filter(isUnpaid).length,
      billCount: completedBills.length,
      voidedCount: voidedCountRow.c,
      itemsSoldQty,
      salesOverTime: sortedDays.map(([date, v]) => ({
        date,
        salesPaisa: v.salesPaisa,
        bills: v.bills,
      })),
    },
    profitOverview: {
      grossRevenuePaisa: totalSalesPaisa,
      cogsPaisa,
      discountsPaisa,
      grossProfitPaisa,
      grossMarginPercent,
      profitOverTime: sortedDays.map(([date, v]) => ({
        date,
        revenuePaisa: v.salesPaisa,
        cogsPaisa: v.cogsPaisa,
        grossProfitPaisa: v.salesPaisa - v.cogsPaisa,
      })),
    },
    productPerformance: {
      bestSelling: Array.from(productPerfMap.values())
        .sort((a, b) => b.revenuePaisa - a.revenuePaisa)
        .slice(0, 15)
        .map((p) => ({
          productId: p.productId,
          productName: p.productName,
          unit: p.unit,
          qtySold: p.qtySold,
          revenuePaisa: p.revenuePaisa,
          grossProfitPaisa: p.revenuePaisa - p.costPaisa,
        })),
      topCategories: Array.from(categoryPerfMap.values())
        .sort((a, b) => b.revenuePaisa - a.revenuePaisa)
        .slice(0, 10),
    },
    inventoryOverview,
  };
}

export function getFullHistoryExportPayload(db: Database.Database) {
  return {
    generatedAt: new Date().toISOString(),
    settings: getSettings(db),
    categories: listCategories(db),
    products: listProducts(db),
    bills: listBillsWithItems(db, 100000),
    stockMovements: listStockMovements(db, undefined, 100000),
    stockReceipts: listStockReceipts(db, 100000),
  };
}
