import crypto from 'node:crypto';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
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
} from '../../src/shared/types.ts';
import { roundQty, writeAudit } from './types.ts';
import { receiptVoidBlocker } from '../../src/shared/stockReceiptVoid.ts';
import { ensureDefaults } from './auth.ts';
import { cleanLabel, productLabel } from '../../src/shared/productLabel.ts';
import { nextReceiptNumber, receiptDayPrefix } from '../../src/shared/receiptNumber.ts';
import { cleanCustomerName, cleanCustomerPhone, isUnpaid } from '../../src/shared/credit.ts';
import { computeInventoryOverview } from '../../src/shared/inventoryStatus.ts';
import { applyEdit, applyPayment, owedPaisa, type BillEdit, type BillPayment } from '../../src/shared/billMoney.ts';

/** Turn raw SQLite/D1 constraint failures into messages a shop owner can act on. */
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
const MAX_MONEY_PAISA = 100_000_000;
const MAX_QTY = 1_000_000;

async function generateReceiptNumber(db: D1Database, isoDate: string): Promise<string> {
  const rows = await db
    .prepare('SELECT receipt_number FROM bills WHERE receipt_number LIKE ?')
    .bind(`${receiptDayPrefix(isoDate)}%`)
    .all<{ receipt_number: string }>();
  return nextReceiptNumber(isoDate, (rows.results || []).map((r) => r.receipt_number));
}

export async function getSettings(db: D1Database): Promise<BusinessSettings> {
  await ensureDefaults(db);
  const row = await db.prepare('SELECT * FROM business_settings WHERE id = 1').first<BusinessSettings>();
  if (!row) throw new Error('Business settings row missing.');
  return row;
}

export async function updateSettings(
  db: D1Database,
  patch: Partial<Omit<BusinessSettings, 'id' | 'updated_at'>>,
  actor = 'owner'
): Promise<BusinessSettings> {
  const current = await getSettings(db);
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

  await db
    .prepare(
      `UPDATE business_settings SET
        business_name = ?, address = ?, phone = ?, receipt_footer = ?,
        receipt_paper_size = ?, currency = ?, default_display_mode = ?,
        default_low_stock_threshold = ?, allow_oversell = ?, updated_at = ?
       WHERE id = 1`
    )
    .bind(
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
    )
    .run();

  await writeAudit(db, actor, 'UPDATE_SETTINGS', 'business_settings', '1', next as unknown as Record<string, unknown>);
  return next;
}

export async function listCategories(db: D1Database): Promise<Category[]> {
  const res = await db.prepare('SELECT * FROM categories ORDER BY is_active DESC, name ASC').all<Category>();
  return res.results || [];
}

export async function upsertCategory(
  db: D1Database,
  input: { id?: string; name: string; is_active?: number }
): Promise<Category> {
  const name = (input.name || '').trim();
  if (!name) throw new Error('Category name is required.');
  const now = new Date().toISOString();
  const id = input.id?.trim() || crypto.randomUUID();
  const isActive = input.is_active === 0 ? 0 : 1;

  const existingById = await db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first<Category>();
  if (existingById) {
    if (isActive === 0) {
      const activeProducts = await db
        .prepare('SELECT COUNT(*) as c FROM products WHERE category_id = ? AND is_active = 1')
        .bind(id)
        .first<{ c: number }>();
      if ((activeProducts?.c ?? 0) > 0) {
        throw new Error('Cannot deactivate a category that still has active products.');
      }
    }
    await db
      .prepare('UPDATE categories SET name = ?, is_active = ?, updated_at = ? WHERE id = ?')
      .bind(name, isActive, now, id)
      .run();
  } else {
    const duplicateName = await db
      .prepare('SELECT * FROM categories WHERE LOWER(name) = LOWER(?)')
      .bind(name)
      .first<Category>();
    if (duplicateName) return duplicateName;

    await db
      .prepare('INSERT INTO categories (id, name, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, isActive, now, now)
      .run();
  }

  return (await db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first<Category>())!;
}

export async function listProducts(db: D1Database): Promise<Product[]> {
  const res = await db.prepare('SELECT * FROM products ORDER BY is_active DESC, name ASC').all<Product>();
  return res.results || [];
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

export async function upsertProduct(db: D1Database, input: UpsertProductInput): Promise<Product> {
  const name = (input.name || '').trim();
  const sku = (input.sku || '').trim();
  const unit = (input.unit || '').trim() || 'pcs';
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

  const existing = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<Product>();

  // Brand: reuse the spelling already in the catalogue so "kolson" and "Kolson" never split into two brands.
  const rawBrand = cleanLabel(input.brand ?? existing?.brand);
  const knownBrand = rawBrand
    ? await db
        .prepare("SELECT brand FROM products WHERE brand != '' AND LOWER(brand) = LOWER(?) LIMIT 1")
        .bind(rawBrand)
        .first<{ brand: string }>()
    : null;
  const brand = knownBrand?.brand ?? rawBrand;
  const sizeLabel = cleanLabel(input.size_label ?? existing?.size_label);

  // Block two items that are the same brand + name + size (only checked when that identity is new or changed).
  const identityChanged =
    !existing ||
    existing.name.toLowerCase() !== name.toLowerCase() ||
    (existing.brand ?? '').toLowerCase() !== brand.toLowerCase() ||
    (existing.size_label ?? '').toLowerCase() !== sizeLabel.toLowerCase();
  if (identityChanged && (brand || sizeLabel)) {
    const clash = await db
      .prepare(
        `SELECT id FROM products
         WHERE id != ? AND LOWER(name) = LOWER(?) AND LOWER(brand) = LOWER(?) AND LOWER(size_label) = LOWER(?)`
      )
      .bind(id, name, brand, sizeLabel)
      .first<{ id: string }>();
    if (clash) {
      throw new Error(
        `"${productLabel({ name, brand, size_label: sizeLabel })}" already exists. Edit that item or pick a different size.`
      );
    }
  }

  const stmts: D1PreparedStatement[] = [];

  if (existing) {
    stmts.push(
      db
        .prepare(
          `UPDATE products SET
            name = ?, sku = ?, barcode = ?, category_id = ?, brand = ?, size_label = ?, description = ?,
            image_url = ?, display_mode = ?, icon_or_initials = ?, unit = ?,
            purchase_cost_paisa = ?, selling_price_paisa = ?, low_stock_threshold = ?,
            is_active = ?, version = version + 1, updated_at = ?
           WHERE id = ?`
        )
        .bind(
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
        )
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
           VALUES (?, 'owner', 'UPDATE_PRODUCT', 'products', ?, ?, '', ?)`
        )
        .bind(
          crypto.randomUUID(),
          id,
          JSON.stringify({
            name,
            brand,
            size_label: sizeLabel,
            sku,
            purchase_cost_paisa: input.purchase_cost_paisa,
            selling_price_paisa: input.selling_price_paisa,
          }),
          now
        )
    );
  } else {
    const openingQty = roundQty(Number(input.opening_stock_qty ?? input.current_qty ?? 0));
    const currentQty = roundQty(Number(input.current_qty ?? openingQty));
    stmts.push(
      db
        .prepare(
          `INSERT INTO products (
            id, name, sku, barcode, category_id, brand, size_label, description, image_url, display_mode,
            icon_or_initials, unit, purchase_cost_paisa, selling_price_paisa,
            current_qty, low_stock_threshold, opening_stock_qty, is_active, version,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .bind(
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
        )
    );

    if (currentQty !== 0) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO stock_movements (
              id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
            ) VALUES (?, ?, ?, ?, 'opening', 'product', ?, 'Opening stock', ?, ?)`
          )
          .bind(crypto.randomUUID(), `opening-${id}`, id, currentQty, id, input.device_id ?? 'server', now)
      );
    }

    stmts.push(
      db
        .prepare(
          `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
           VALUES (?, 'owner', 'CREATE_PRODUCT', 'products', ?, ?, '', ?)`
        )
        .bind(crypto.randomUUID(), id, JSON.stringify({ name, brand, size_label: sizeLabel, sku, openingQty }), now)
    );
  }

  await db.batch(stmts);
  return (await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<Product>())!;
}

export type DeleteProductOutcome = 'deleted' | 'archived';

export async function deleteProduct(
  db: D1Database,
  productId: string,
  actor = 'owner'
): Promise<{ outcome: DeleteProductOutcome; product_id: string }> {
  const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(productId).first<Product>();
  if (!product) return { outcome: 'deleted', product_id: productId };

  const [billRef, receiptRef] = await Promise.all([
    db.prepare('SELECT COUNT(*) as c FROM bill_items WHERE product_id = ?').bind(productId).first<{ c: number }>(),
    db.prepare('SELECT COUNT(*) as c FROM stock_receipt_items WHERE product_id = ?').bind(productId).first<{ c: number }>(),
  ]);
  const used = (billRef?.c ?? 0) + (receiptRef?.c ?? 0);
  const now = new Date().toISOString();
  const details = {
    name: product.name,
    brand: product.brand,
    size_label: product.size_label,
    sku: product.sku,
    qty: product.current_qty,
  };

  if (used > 0) {
    await db.batch([
      db
        .prepare('UPDATE products SET is_active = 0, version = version + 1, updated_at = ? WHERE id = ?')
        .bind(now, productId),
      db
        .prepare(
          `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
           VALUES (?, ?, 'ARCHIVE_PRODUCT', 'products', ?, ?, '', ?)`
        )
        .bind(crypto.randomUUID(), actor, productId, JSON.stringify(details), now),
    ]);
    return { outcome: 'archived', product_id: productId };
  }

  await db.batch([
    db.prepare('DELETE FROM stock_movements WHERE product_id = ?').bind(productId),
    db.prepare('DELETE FROM products WHERE id = ?').bind(productId),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
         VALUES (?, ?, 'DELETE_PRODUCT', 'products', ?, ?, '', ?)`
      )
      .bind(crypto.randomUUID(), actor, productId, JSON.stringify(details), now),
  ]);
  return { outcome: 'deleted', product_id: productId };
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

export async function completeBill(
  db: D1Database,
  input: CompleteBillInput
): Promise<{ bill: BillWithItems; duplicate: boolean; conflicts: string[] }> {
  if (!input.client_tx_id) throw new Error('client_tx_id is required.');
  if (!input.items || input.items.length === 0) {
    throw new Error('Bill must contain at least one line item.');
  }

  const existingBill = await db
    .prepare('SELECT * FROM bills WHERE client_tx_id = ?')
    .bind(input.client_tx_id)
    .first<Bill>();

  if (existingBill) {
    const itemsRes = await db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').bind(existingBill.id).all<BillItem>();
    return {
      bill: { ...existingBill, items: itemsRes.results || [] },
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

  const settings = await getSettings(db);
  const now = input.created_at || new Date().toISOString();
  const billId = input.id?.trim() || crypto.randomUUID();
  const deviceId = input.device_id || 'server';
  const conflicts: string[] = [];

  const receiptNumber =
    input.receipt_number && !(await db.prepare('SELECT 1 FROM bills WHERE receipt_number = ?').bind(input.receipt_number).first())
      ? input.receipt_number
      : await generateReceiptNumber(db, now);

  let subtotalPaisa = 0;
  const preparedItems: BillItem[] = [];
  // Stock is deducted after this loop, so lines for the same product must be counted together.
  const reservedQty = new Map<string, number>();

  for (const line of input.items) {
    const qty = roundQty(Number(line.qty));
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error('Line item quantity must be greater than zero.');
    }

    const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(line.product_id).first<Product>();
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

  if (discountPaisa > subtotalPaisa) discountPaisa = subtotalPaisa;
  const totalPaisa = Math.max(0, subtotalPaisa - discountPaisa);

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO bills (
          id, receipt_number, client_tx_id, subtotal_paisa, discount_type,
          discount_value, discount_paisa, total_paisa, payment_method,
          payment_status, customer_name, customer_phone, paid_at,
          status, device_id, created_at, voided_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, NULL)`
      )
      .bind(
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
      ),
  ];

  for (const item of preparedItems) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO bill_items (
            id, bill_id, product_id, product_name_snapshot, unit_snapshot,
            qty, unit_price_paisa, unit_cost_paisa, line_total_paisa, line_cost_paisa
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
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
        )
    );
    stmts.push(
      db
        .prepare('UPDATE products SET current_qty = ROUND(current_qty - ?, 3), version = version + 1, updated_at = ? WHERE id = ?')
        .bind(item.qty, now, item.product_id)
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO stock_movements (
            id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
          ) VALUES (?, ?, ?, ?, 'sale', 'bill', ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          `${input.client_tx_id}:${item.id}`,
          item.product_id,
          -item.qty,
          billId,
          `Sale ${receiptNumber}`,
          deviceId,
          now
        )
    );
  }

  await db.batch(stmts);
  const bill = (await db.prepare('SELECT * FROM bills WHERE id = ?').bind(billId).first<Bill>())!;
  return {
    bill: { ...bill, items: preparedItems },
    duplicate: false,
    conflicts,
  };
}

async function readBill(db: D1Database, billId: string): Promise<BillWithItems> {
  const bill = await db.prepare('SELECT * FROM bills WHERE id = ?').bind(billId).first<Bill>();
  if (!bill) throw new Error('Bill not found.');
  const itemsRes = await db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').bind(billId).all<BillItem>();
  return { ...bill, items: itemsRes.results || [] };
}

function saveMoneyStmt(db: D1Database, b: Bill): D1PreparedStatement {
  return db
    .prepare('UPDATE bills SET payment_status = ?, payment_method = ?, paid_at = ?, paid_paisa = ?, payments_json = ? WHERE id = ?')
    .bind(b.payment_status, b.payment_method, b.paid_at ?? null, b.paid_paisa ?? 0, b.payments_json ?? '[]', b.id);
}

export async function payBill(
  db: D1Database,
  billId: string,
  payment: BillPayment,
  deviceId: string
): Promise<BillWithItems> {
  if (!PAYMENT_METHODS.includes(payment.method)) {
    throw new Error('Choose how the customer paid: cash, bank transfer or other.');
  }
  const bill = await readBill(db, billId);
  const next = applyPayment(bill, payment);
  if (next === bill) return bill;
  await db.batch([
    saveMoneyStmt(db, next),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
         VALUES (?, 'owner', 'PAY_BILL', 'bills', ?, ?, '', ?)`
      )
      .bind(crypto.randomUUID(), billId, JSON.stringify({ ...payment, device_id: deviceId }), new Date().toISOString()),
  ]);
  return readBill(db, billId);
}

/** Pays whatever is still owed. Settling twice (a retried sync) is harmless. */
export async function settleBill(
  db: D1Database,
  billId: string,
  method: PaymentMethod,
  paidAt: string | undefined,
  deviceId: string
): Promise<{ bill: BillWithItems; alreadyPaid: boolean }> {
  if (!PAYMENT_METHODS.includes(method)) {
    throw new Error('Choose how the customer paid: cash, bank transfer or other.');
  }

  const bill = await readBill(db, billId);
  if (bill.status === 'voided') throw new Error('A voided bill cannot be marked as paid.');
  if (bill.payment_status !== 'unpaid') {
    return { bill, alreadyPaid: true };
  }

  const payment: BillPayment = {
    id: crypto.randomUUID(),
    amount_paisa: owedPaisa(bill),
    method,
    paid_at: paidAt || new Date().toISOString(),
  };
  return { bill: await payBill(db, billId, payment, deviceId), alreadyPaid: false };
}

export async function editBill(
  db: D1Database,
  billId: string,
  edit: BillEdit,
  deviceId: string
): Promise<BillWithItems> {
  const before = await readBill(db, billId);
  if (before.last_edit_id === edit.edit_id) return before;

  const productsRes = await db.prepare('SELECT * FROM products').all<Product>();
  const products = new Map((productsRes.results || []).map((p) => [p.id, p]));
  const { bill, stock } = applyEdit(before, edit, products);

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE bills SET subtotal_paisa = ?, discount_type = ?, discount_value = ?, discount_paisa = ?, total_paisa = ?,
          customer_name = ?, customer_phone = ?, revision = ?, last_edit_id = ?, created_at = ? WHERE id = ?`
      )
      .bind(
        bill.subtotal_paisa,
        bill.discount_type,
        bill.discount_value,
        bill.discount_paisa,
        bill.total_paisa,
        bill.customer_name,
        bill.customer_phone,
        bill.revision,
        edit.edit_id,
        bill.created_at,
        billId
      ),
    saveMoneyStmt(db, bill),
    db.prepare('DELETE FROM bill_items WHERE bill_id = ?').bind(billId),
    ...bill.items.map((i) =>
      db
        .prepare(
          `INSERT INTO bill_items (id, bill_id, product_id, product_name_snapshot, unit_snapshot, qty,
            unit_price_paisa, unit_cost_paisa, line_total_paisa, line_cost_paisa) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          i.id,
          billId,
          i.product_id,
          i.product_name_snapshot,
          i.unit_snapshot,
          i.qty,
          i.unit_price_paisa,
          i.unit_cost_paisa,
          i.line_total_paisa,
          i.line_cost_paisa
        )
    ),
    ...stock.flatMap((s) => [
      db
        .prepare('UPDATE products SET current_qty = ROUND(current_qty - ?, 3), version = version + 1, updated_at = ? WHERE id = ?')
        .bind(s.delta, edit.edited_at, s.product_id),
      db
        .prepare(
          `INSERT INTO stock_movements (id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at)
           VALUES (?, ?, ?, ?, 'correction', 'bill_edit', ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          `${edit.edit_id}:${s.product_id}`,
          s.product_id,
          -s.delta,
          billId,
          `Bill edited (${bill.receipt_number})`,
          deviceId,
          edit.edited_at
        ),
    ]),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
         VALUES (?, 'owner', 'EDIT_BILL', 'bills', ?, ?, '', ?)`
      )
      .bind(crypto.randomUUID(), billId, JSON.stringify({ before, after: bill, device_id: deviceId }), new Date().toISOString()),
  ];

  await db.batch(stmts);
  return readBill(db, billId);
}

export async function voidBill(
  db: D1Database,
  billId: string,
  reason: string,
  deviceId = 'server'
): Promise<{ bill: BillWithItems; alreadyVoided: boolean }> {
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('A void reason is required.');
  }

  const bill = await db.prepare('SELECT * FROM bills WHERE id = ?').bind(billId).first<Bill>();
  if (!bill) throw new Error('Bill not found.');

  const itemsRes = await db.prepare('SELECT * FROM bill_items WHERE bill_id = ?').bind(billId).all<BillItem>();
  const items = itemsRes.results || [];

  if (bill.status === 'voided') {
    const voidRec = await db.prepare('SELECT * FROM void_records WHERE bill_id = ?').bind(billId).first<VoidRecord>();
    return {
      bill: { ...bill, items, void_record: voidRec ?? null },
      alreadyVoided: true,
    };
  }

  const now = new Date().toISOString();
  const txId = `void-${billId}`;
  const voidRecord: VoidRecord = {
    id: crypto.randomUUID(),
    bill_id: billId,
    tx_id: txId,
    reason: cleanReason,
    voided_by: 'owner',
    created_at: now,
  };

  const stmts: D1PreparedStatement[] = [
    db.prepare("UPDATE bills SET status = 'voided', voided_at = ? WHERE id = ?").bind(now, billId),
    db
      .prepare('INSERT INTO void_records (id, bill_id, tx_id, reason, voided_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(
        voidRecord.id,
        voidRecord.bill_id,
        voidRecord.tx_id,
        voidRecord.reason,
        voidRecord.voided_by,
        voidRecord.created_at
      ),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
         VALUES (?, 'owner', 'VOID_BILL', 'bills', ?, ?, '', ?)`
      )
      .bind(crypto.randomUUID(), billId, JSON.stringify({ receipt_number: bill.receipt_number, reason: cleanReason }), now),
  ];

  for (const item of items) {
    stmts.push(
      db
        .prepare('UPDATE products SET current_qty = ROUND(current_qty + ?, 3), version = version + 1, updated_at = ? WHERE id = ?')
        .bind(item.qty, now, item.product_id)
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO stock_movements (
            id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
          ) VALUES (?, ?, ?, ?, 'void_reversal', 'bill', ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          `${txId}:${item.id}`,
          item.product_id,
          item.qty,
          billId,
          `Void reversal (${bill.receipt_number}): ${cleanReason}`,
          deviceId,
          now
        )
    );
  }

  await db.batch(stmts);
  const updatedBill = (await db.prepare('SELECT * FROM bills WHERE id = ?').bind(billId).first<Bill>())!;
  return {
    bill: { ...updatedBill, items, void_record: voidRecord },
    alreadyVoided: false,
  };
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

export async function receiveStock(
  db: D1Database,
  input: ReceiveStockInput
): Promise<{ receipt: StockReceiptWithItems; duplicate: boolean }> {
  if (!input.client_tx_id) throw new Error('client_tx_id is required.');
  if (!input.items || input.items.length === 0) {
    throw new Error('At least one product is required on a stock receipt.');
  }

  const existing = await db
    .prepare('SELECT * FROM stock_receipts WHERE client_tx_id = ?')
    .bind(input.client_tx_id)
    .first<StockReceipt>();

  if (existing) {
    const itemsRes = await db
      .prepare('SELECT * FROM stock_receipt_items WHERE stock_receipt_id = ?')
      .bind(existing.id)
      .all<StockReceiptItem>();
    return { receipt: { ...existing, items: itemsRes.results || [] }, duplicate: true };
  }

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
    const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(line.product_id).first<Product>();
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

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO stock_receipts (
          id, client_tx_id, receipt_ref, supplier_name, received_at, notes, total_cost_paisa, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        receiptId,
        input.client_tx_id,
        receiptRef,
        (input.supplier_name || '').trim(),
        receivedAt,
        (input.notes || '').trim(),
        totalCostPaisa,
        now
      ),
  ];

  for (const item of preparedItems) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO stock_receipt_items (
            id, stock_receipt_id, product_id, qty, unit_cost_paisa, line_cost_paisa
          ) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(item.id, item.stock_receipt_id, item.product_id, item.qty, item.unit_cost_paisa, item.line_cost_paisa)
    );
    stmts.push(
      db
        .prepare(
          `UPDATE products SET
            current_qty = ROUND(current_qty + ?, 3),
            purchase_cost_paisa = ?,
            version = version + 1,
            updated_at = ?
           WHERE id = ?`
        )
        .bind(item.qty, item.unit_cost_paisa, now, item.product_id)
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO stock_movements (
            id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
          ) VALUES (?, ?, ?, ?, 'stock_receipt', 'stock_receipt', ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          `${input.client_tx_id}:${item.id}`,
          item.product_id,
          item.qty,
          receiptId,
          `Incoming stock${input.supplier_name ? ` from ${input.supplier_name.trim()}` : ''} (${receiptRef})`,
          deviceId,
          receivedAt
        )
    );
  }

  await db.batch(stmts);
  const receipt = (await db.prepare('SELECT * FROM stock_receipts WHERE id = ?').bind(receiptId).first<StockReceipt>())!;
  return {
    receipt: { ...receipt, items: preparedItems },
    duplicate: false,
  };
}

export async function voidStockReceipt(
  db: D1Database,
  receiptId: string,
  reason: string,
  deviceId = 'server'
): Promise<{ receipt: StockReceiptWithItems; alreadyVoided: boolean }> {
  const cleanReason = reason.trim();
  if (!cleanReason) throw new Error('A reason is required to cancel a stock receipt.');

  const receipt = await db.prepare('SELECT * FROM stock_receipts WHERE id = ?').bind(receiptId).first<StockReceipt>();
  if (!receipt) throw new Error('Stock receipt not found.');
  const itemsRes = await db
    .prepare('SELECT * FROM stock_receipt_items WHERE stock_receipt_id = ?')
    .bind(receiptId)
    .all<StockReceiptItem>();
  const items = itemsRes.results || [];
  if (receipt.voided_at) return { receipt: { ...receipt, items }, alreadyVoided: true };

  const lines = [];
  for (const item of items) {
    const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(item.product_id).first<Product>();
    lines.push({
      label: product ? productLabel(product) : item.product_id,
      unit: product?.unit ?? '',
      received: item.qty,
      onHand: product?.current_qty ?? 0,
    });
  }
  const blocker = receiptVoidBlocker(lines);
  if (blocker) throw new Error(blocker);

  const now = new Date().toISOString();
  const txId = `void-receipt-${receiptId}`;
  const stmts: D1PreparedStatement[] = [
    db.prepare('UPDATE stock_receipts SET voided_at = ?, void_reason = ? WHERE id = ?').bind(now, cleanReason, receiptId),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details_json, ip_address, created_at)
         VALUES (?, 'owner', 'VOID_STOCK_RECEIPT', 'stock_receipts', ?, ?, '', ?)`
      )
      .bind(crypto.randomUUID(), receiptId, JSON.stringify({ receipt_ref: receipt.receipt_ref, reason: cleanReason }), now),
  ];
  for (const item of items) {
    stmts.push(
      db
        .prepare('UPDATE products SET current_qty = ROUND(current_qty - ?, 3), version = version + 1, updated_at = ? WHERE id = ?')
        .bind(item.qty, now, item.product_id)
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO stock_movements (
            id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
          ) VALUES (?, ?, ?, ?, 'void_reversal', 'stock_receipt', ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          `${txId}:${item.id}`,
          item.product_id,
          -item.qty,
          receiptId,
          `Cancelled stock receipt (${receipt.receipt_ref}): ${cleanReason}`,
          deviceId,
          now
        )
    );
  }
  await db.batch(stmts);
  return { receipt: { ...receipt, voided_at: now, void_reason: cleanReason, items }, alreadyVoided: false };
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

export async function adjustStock(
  db: D1Database,
  input: AdjustStockInput
): Promise<{ movement: StockMovement; product: Product; duplicate: boolean }> {
  const reason = (input.reason || '').trim();
  if (!reason) throw new Error('A reason is required for stock adjustments.');
  const qtyChange = roundQty(Number(input.qty_change));
  if (!Number.isFinite(qtyChange) || qtyChange === 0) {
    throw new Error('Quantity change must be non-zero.');
  }

  const existingMove = await db
    .prepare('SELECT * FROM stock_movements WHERE tx_id = ?')
    .bind(input.client_tx_id)
    .first<StockMovement>();

  if (existingMove) {
    const product = (await db.prepare('SELECT * FROM products WHERE id = ?').bind(existingMove.product_id).first<Product>())!;
    return { movement: existingMove, product, duplicate: true };
  }

  const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(input.product_id).first<Product>();
  if (!product) throw new Error('Product not found.');

  const now = input.created_at || new Date().toISOString();
  const movementId = crypto.randomUUID();
  const deviceId = input.device_id || 'server';

  await db.batch([
    db
      .prepare('UPDATE products SET current_qty = ROUND(current_qty + ?, 3), version = version + 1, updated_at = ? WHERE id = ?')
      .bind(qtyChange, now, product.id),
    db
      .prepare(
        `INSERT INTO stock_movements (
          id, tx_id, product_id, qty_change, movement_type, reference_type, reference_id, reason, device_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`
      )
      .bind(movementId, input.client_tx_id, product.id, qtyChange, input.movement_type, movementId, reason, deviceId, now),
  ]);

  const updatedProduct = (await db.prepare('SELECT * FROM products WHERE id = ?').bind(product.id).first<Product>())!;
  const movement = (await db.prepare('SELECT * FROM stock_movements WHERE id = ?').bind(movementId).first<StockMovement>())!;
  return { movement, product: updatedProduct, duplicate: false };
}

export async function listBillsWithItems(db: D1Database, limit = 500): Promise<BillWithItems[]> {
  const billsRes = await db.prepare('SELECT * FROM bills ORDER BY created_at DESC LIMIT ?').bind(limit).all<Bill>();
  const bills = billsRes.results || [];
  if (bills.length === 0) return [];

  const itemsByBill = new Map<string, BillItem[]>();
  const voidByBill = new Map<string, VoidRecord>();

  // Chunk IN queries to stay safely below D1's 100 bound-parameter limit
  for (let i = 0; i < bills.length; i += 80) {
    const ids = bills.slice(i, i + 80).map((b) => b.id);
    const placeholders = ids.map(() => '?').join(', ');
    const [itemsRes, voidsRes] = await Promise.all([
      db.prepare(`SELECT * FROM bill_items WHERE bill_id IN (${placeholders})`).bind(...ids).all<BillItem>(),
      db.prepare(`SELECT * FROM void_records WHERE bill_id IN (${placeholders})`).bind(...ids).all<VoidRecord>(),
    ]);
    for (const item of itemsRes.results || []) {
      const list = itemsByBill.get(item.bill_id) || [];
      list.push(item);
      itemsByBill.set(item.bill_id, list);
    }
    for (const vr of voidsRes.results || []) {
      voidByBill.set(vr.bill_id, vr);
    }
  }

  return bills.map((b) => ({
    ...b,
    items: itemsByBill.get(b.id) || [],
    void_record: voidByBill.get(b.id) ?? null,
  }));
}

export async function listStockMovements(db: D1Database, productId?: string, limit = 500): Promise<StockMovement[]> {
  const res = productId
    ? await db
        .prepare(
          `SELECT m.*, p.name as product_name, p.brand as product_brand, p.size_label as product_size, p.unit as unit
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           WHERE m.product_id = ?
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .bind(productId, limit)
        .all<StockMovement & { product_brand?: string; product_size?: string }>()
    : await db
        .prepare(
          `SELECT m.*, p.name as product_name, p.brand as product_brand, p.size_label as product_size, p.unit as unit
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .bind(limit)
        .all<StockMovement & { product_brand?: string; product_size?: string }>();

  return (res.results || []).map(({ product_brand, product_size, ...m }) => ({
    ...m,
    product_name: productLabel({ name: m.product_name ?? '', brand: product_brand, size_label: product_size }),
  }));
}

export async function listStockReceipts(db: D1Database, limit = 200): Promise<StockReceiptWithItems[]> {
  const recRes = await db
    .prepare('SELECT * FROM stock_receipts ORDER BY received_at DESC LIMIT ?')
    .bind(limit)
    .all<StockReceipt>();
  const receipts = recRes.results || [];
  if (receipts.length === 0) return [];

  const itemsByReceipt = new Map<string, Array<StockReceiptItem & { product_name?: string; unit?: string }>>();
  for (let i = 0; i < receipts.length; i += 80) {
    const ids = receipts.slice(i, i + 80).map((r) => r.id);
    const placeholders = ids.map(() => '?').join(', ');
    const itemsRes = await db
      .prepare(
        `SELECT sri.*, p.name as product_name, p.brand as product_brand, p.size_label as product_size, p.unit as unit
         FROM stock_receipt_items sri
         JOIN products p ON p.id = sri.product_id
         WHERE sri.stock_receipt_id IN (${placeholders})`
      )
      .bind(...ids)
      .all<StockReceiptItem & { product_name?: string; product_brand?: string; product_size?: string; unit?: string }>();
    for (const { product_brand, product_size, ...item } of itemsRes.results || []) {
      const list = itemsByReceipt.get(item.stock_receipt_id) || [];
      list.push({
        ...item,
        product_name: productLabel({ name: item.product_name ?? '', brand: product_brand, size_label: product_size }),
      });
      itemsByReceipt.set(item.stock_receipt_id, list);
    }
  }

  return receipts.map((r) => ({
    ...r,
    items: itemsByReceipt.get(r.id) || [],
  }));
}

export interface SyncPushResultItem {
  client_tx_id: string;
  status: 'applied' | 'duplicate_ignored' | 'conflict_flagged' | 'failed';
  conflict_details?: string;
  error?: string;
}

export async function processSyncBatch(
  db: D1Database,
  operations: SyncQueueItem[]
): Promise<{ results: SyncPushResultItem[]; conflicts: Array<{ client_tx_id: string; details: string }> }> {
  const results: SyncPushResultItem[] = [];
  const conflicts: Array<{ client_tx_id: string; details: string }> = [];

  for (const op of operations) {
    const existingSync = await db
      .prepare('SELECT status, conflict_details FROM synchronization_records WHERE client_tx_id = ?')
      .bind(op.client_tx_id)
      .first<{ status: string; conflict_details: string }>();

    if (existingSync && existingSync.status !== 'failed') {
      results.push({ client_tx_id: op.client_tx_id, status: 'duplicate_ignored' });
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

      if (op.expected_versions) {
        for (const [productId, expectedVer] of Object.entries(op.expected_versions)) {
          const prod = await db
            .prepare('SELECT id, name, sku, version, current_qty FROM products WHERE id = ?')
            .bind(productId)
            .first<{ id: string; name: string; sku: string; version: number; current_qty: number }>();
          if (prod && prod.version !== expectedVer) {
            conflictMessages.push(
              `${prod.name} (${prod.sku}) was modified on another device (local v${expectedVer}, server v${prod.version}, server qty ${prod.current_qty}).`
            );
          }
        }
      }

      if (op.operation_type === 'UPSERT_CATEGORY') {
        await upsertCategory(db, op.payload as { id?: string; name: string; is_active?: number });
      } else if (op.operation_type === 'UPSERT_PRODUCT') {
        await upsertProduct(db, op.payload as unknown as UpsertProductInput);
      } else if (op.operation_type === 'DELETE_PRODUCT') {
        await deleteProduct(db, String((op.payload as { id?: string }).id || ''));
      } else if (op.operation_type === 'COMPLETE_BILL') {
        const res = await completeBill(db, {
          ...(op.payload as unknown as CompleteBillInput),
          client_tx_id: op.client_tx_id,
          device_id: op.device_id,
          allow_offline_oversell: true,
        });
        conflictMessages = conflictMessages.concat(res.conflicts);
      } else if (op.operation_type === 'VOID_BILL') {
        const p = op.payload as { bill_id: string; reason: string };
        await voidBill(db, p.bill_id, p.reason, op.device_id);
      } else if (op.operation_type === 'SETTLE_BILL') {
        const p = op.payload as { bill_id: string; payment_method: PaymentMethod; paid_at?: string };
        await settleBill(db, p.bill_id, p.payment_method, p.paid_at, op.device_id);
      } else if (op.operation_type === 'PAY_BILL') {
        const p = op.payload as { bill_id: string; payment: BillPayment };
        await payBill(db, p.bill_id, p.payment, op.device_id);
      } else if (op.operation_type === 'EDIT_BILL') {
        const p = op.payload as { bill_id: string; edit: BillEdit };
        await editBill(db, p.bill_id, p.edit, op.device_id);
      } else if (op.operation_type === 'RECEIVE_STOCK') {
        await receiveStock(db, {
          ...(op.payload as unknown as ReceiveStockInput),
          client_tx_id: op.client_tx_id,
          device_id: op.device_id,
        });
      } else if (op.operation_type === 'VOID_STOCK_RECEIPT') {
        const p = op.payload as { receipt_id: string; reason: string };
        await voidStockReceipt(db, p.receipt_id, p.reason, op.device_id);
      } else if (op.operation_type === 'ADJUST_STOCK') {
        await adjustStock(db, {
          ...(op.payload as unknown as AdjustStockInput),
          client_tx_id: op.client_tx_id,
          device_id: op.device_id,
        });
      } else if (op.operation_type === 'UPDATE_SETTINGS') {
        await updateSettings(db, op.payload as Partial<BusinessSettings>);
      } else {
        throw new Error(`Unsupported sync operation: ${op.operation_type}`);
      }

      const hasConflict = conflictMessages.length > 0;
      const status = hasConflict ? 'conflict_flagged' : 'applied';
      const conflictDetails = conflictMessages.join(' | ');

      await db
        .prepare(
          `INSERT INTO synchronization_records (
            id, client_tx_id, device_id, operation_type, status, payload_hash, conflict_detected, conflict_details, processed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(client_tx_id) DO UPDATE SET
            status = excluded.status,
            conflict_detected = excluded.conflict_detected,
            conflict_details = excluded.conflict_details,
            processed_at = excluded.processed_at`
        )
        .bind(
          crypto.randomUUID(),
          op.client_tx_id,
          op.device_id,
          op.operation_type,
          status,
          payloadHash,
          hasConflict ? 1 : 0,
          conflictDetails,
          now
        )
        .run();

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
      await db
        .prepare(
          `INSERT INTO synchronization_records (
            id, client_tx_id, device_id, operation_type, status, payload_hash, conflict_detected, conflict_details, processed_at
          ) VALUES (?, ?, ?, ?, 'failed', ?, 0, ?, ?)
          ON CONFLICT(client_tx_id) DO UPDATE SET
            status = 'failed',
            conflict_details = excluded.conflict_details,
            processed_at = excluded.processed_at`
        )
        .bind(crypto.randomUUID(), op.client_tx_id, op.device_id, op.operation_type, payloadHash, msg, now)
        .run();

      results.push({ client_tx_id: op.client_tx_id, status: 'failed', error: msg });
    }
  }

  return { results, conflicts };
}

export async function getAnalytics(db: D1Database, startIso: string, endIso: string): Promise<AnalyticsData> {
  const [completedRes, voidedRow, billItemsRes, allProducts] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM bills
         WHERE created_at >= ? AND created_at <= ? AND status = 'completed'
         ORDER BY created_at ASC`
      )
      .bind(startIso, endIso)
      .all<Bill>(),
    db
      .prepare(
        `SELECT COUNT(*) as c FROM bills
         WHERE created_at >= ? AND created_at <= ? AND status = 'voided'`
      )
      .bind(startIso, endIso)
      .first<{ c: number }>(),
    db
      .prepare(
        `SELECT bi.*, b.created_at as bill_created_at, b.discount_paisa, b.subtotal_paisa,
                p.category_id, COALESCE(c.name, 'Uncategorized') as category_name
         FROM bill_items bi
         JOIN bills b ON b.id = bi.bill_id
         LEFT JOIN products p ON p.id = bi.product_id
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE b.created_at >= ? AND b.created_at <= ? AND b.status = 'completed'`
      )
      .bind(startIso, endIso)
      .all<
        BillItem & {
          bill_created_at: string;
          discount_paisa: number;
          subtotal_paisa: number;
          category_id: string | null;
          category_name: string;
        }
      >(),
    listProducts(db),
  ]);

  const completedBills = completedRes.results || [];
  const billItemsRows = billItemsRes.results || [];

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
  const inventoryOverview = computeInventoryOverview(allProducts);

  return {
    range: { start: startIso, end: endIso },
    salesOverview: {
      totalSalesPaisa,
      unpaidPaisa: completedBills.filter(isUnpaid).reduce((sum, b) => sum + owedPaisa(b), 0),
      unpaidCount: completedBills.filter(isUnpaid).length,
      billCount: completedBills.length,
      voidedCount: voidedRow?.c ?? 0,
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

export async function getFullHistoryExportPayload(db: D1Database) {
  const [settings, categories, products, bills, stockMovements, stockReceipts] = await Promise.all([
    getSettings(db),
    listCategories(db),
    listProducts(db),
    listBillsWithItems(db, 10000),
    listStockMovements(db, undefined, 10000),
    listStockReceipts(db, 10000),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    settings,
    categories,
    products,
    bills,
    stockMovements,
    stockReceipts,
  };
}
