import { applyEdit, applyPayment, type BillEdit } from '../shared/billMoney.ts';
import type {
  BillWithItems,
  BusinessSettings,
  CartItem,
  Category,
  DiscountType,
  MovementType,
  PaymentMethod,
  Product,
  StockMovement,
  StockReceiptWithItems,
  SyncConflict,
  SyncQueueItem,
} from '../shared/types.ts';
import { receiptVoidBlocker } from '../shared/stockReceiptVoid.ts';
import { productLabel } from '../shared/productLabel.ts';
import { nextReceiptNumber } from '../shared/receiptNumber.ts';
import { cleanCustomerName, cleanCustomerPhone } from '../shared/credit.ts';

const DB_NAME = 'jamal_frozen_food_v1';
const DB_VERSION = 1;

export interface DraftCartState {
  id: 'active';
  items: CartItem[];
  discountType: DiscountType;
  discountValue: number;
  paymentMethod: PaymentMethod;
  updatedAt: string;
}

export interface OfflineAuthVerifier {
  id: 'offline_auth';
  saltHex: string;
  hashHex: string;
  updatedAt: string;
}

const DEFAULT_SETTINGS: BusinessSettings = {
  id: 1,
  business_name: 'Jamal Frozen Food',
  address: '',
  phone: '',
  receipt_footer: 'Thank you for shopping at Jamal Frozen Food.',
  receipt_paper_size: '80mm',
  currency: 'PKR',
  default_display_mode: 'grid',
  default_low_stock_threshold: 5,
  allow_oversell: 0,
  updated_at: new Date().toISOString(),
};

let dbPromise: Promise<IDBDatabase> | null = null;

export function openLocalDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('categories')) {
        db.createObjectStore('categories', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('products')) {
        const pStore = db.createObjectStore('products', { keyPath: 'id' });
        pStore.createIndex('by_sku', 'sku', { unique: false });
      }
      if (!db.objectStoreNames.contains('bills')) {
        const bStore = db.createObjectStore('bills', { keyPath: 'id' });
        bStore.createIndex('by_created_at', 'created_at', { unique: false });
      }
      if (!db.objectStoreNames.contains('stock_movements')) {
        const mStore = db.createObjectStore('stock_movements', { keyPath: 'id' });
        mStore.createIndex('by_product_id', 'product_id', { unique: false });
      }
      if (!db.objectStoreNames.contains('stock_receipts')) {
        db.createObjectStore('stock_receipts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('sync_queue')) {
        db.createObjectStore('sync_queue', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('conflicts')) {
        db.createObjectStore('conflicts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('draft_cart')) {
        db.createObjectStore('draft_cart', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'id' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getDeviceId(): Promise<string> {
  const db = await openLocalDb();
  const tx = db.transaction('meta', 'readwrite');
  const store = tx.objectStore('meta');
  const existing = (await reqToPromise(store.get('device_id'))) as { id: string; value: string } | undefined;
  if (existing?.value) return existing.value;
  const newId = `dev-${crypto.randomUUID().slice(0, 8)}`;
  store.put({ id: 'device_id', value: newId });
  await txDone(tx);
  return newId;
}

export async function saveOfflinePasswordVerifier(password: string): Promise<void> {
  if (!crypto?.subtle) return;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const toHex = (arr: Uint8Array) => Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  const db = await openLocalDb();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({
    id: 'offline_auth',
    saltHex: toHex(salt),
    hashHex: toHex(new Uint8Array(bits)),
    updatedAt: new Date().toISOString(),
  } satisfies OfflineAuthVerifier);
  await txDone(tx);
}

export async function verifyOfflinePassword(password: string): Promise<boolean> {
  if (!crypto?.subtle) return false;
  const db = await openLocalDb();
  const tx = db.transaction('meta', 'readonly');
  const rec = (await reqToPromise(tx.objectStore('meta').get('offline_auth'))) as OfflineAuthVerifier | undefined;
  if (!rec) return false;

  const fromHex = (hex: string) =>
    new Uint8Array(hex.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) ?? []);
  const salt = fromHex(rec.saltHex);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const candidate = Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return candidate === rec.hashHex;
}

export async function hasOfflineSnapshot(): Promise<boolean> {
  const db = await openLocalDb();
  const tx = db.transaction('meta', 'readonly');
  const rec = await reqToPromise(tx.objectStore('meta').get('offline_auth'));
  return Boolean(rec);
}

export async function getAllLocalData() {
  const db = await openLocalDb();
  const tx = db.transaction(
    ['settings', 'categories', 'products', 'bills', 'stock_movements', 'stock_receipts', 'sync_queue', 'conflicts'],
    'readonly'
  );
  const [settings, categories, products, bills, stockMovements, stockReceipts, syncQueue, conflicts] =
    await Promise.all([
      reqToPromise(tx.objectStore('settings').get(1)) as Promise<BusinessSettings | undefined>,
      reqToPromise(tx.objectStore('categories').getAll()) as Promise<Category[]>,
      reqToPromise(tx.objectStore('products').getAll()) as Promise<Product[]>,
      reqToPromise(tx.objectStore('bills').getAll()) as Promise<BillWithItems[]>,
      reqToPromise(tx.objectStore('stock_movements').getAll()) as Promise<StockMovement[]>,
      reqToPromise(tx.objectStore('stock_receipts').getAll()) as Promise<StockReceiptWithItems[]>,
      reqToPromise(tx.objectStore('sync_queue').getAll()) as Promise<SyncQueueItem[]>,
      reqToPromise(tx.objectStore('conflicts').getAll()) as Promise<SyncConflict[]>,
    ]);

  const pendingClientTxIds = new Set(syncQueue.map((q) => q.client_tx_id));

  return {
    settings: settings ?? DEFAULT_SETTINGS,
    categories: categories.sort((a, b) => b.is_active - a.is_active || a.name.localeCompare(b.name)),
    products: products
      .map((p) => ({ ...p, brand: p.brand ?? '', size_label: p.size_label ?? '' }))
      .sort((a, b) => b.is_active - a.is_active || a.name.localeCompare(b.name)),
    bills: bills
      .map((b) => ({ ...b, pending_sync: pendingClientTxIds.has(b.client_tx_id) }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    stockMovements: stockMovements.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    stockReceipts: stockReceipts
      .map((r) => ({ ...r, pending_sync: pendingClientTxIds.has(r.client_tx_id) }))
      .sort((a, b) => b.received_at.localeCompare(a.received_at)),
    syncQueue: syncQueue.sort((a, b) => a.created_at.localeCompare(b.created_at)),
    conflicts: conflicts.sort((a, b) => b.detected_at.localeCompare(a.detected_at)),
  };
}

export async function hydrateFromServerSnapshot(snapshot: {
  settings: BusinessSettings;
  categories: Category[];
  products: Product[];
  bills: BillWithItems[];
  stockMovements: StockMovement[];
  stockReceipts: StockReceiptWithItems[];
}) {
  const db = await openLocalDb();
  const tx = db.transaction(
    ['settings', 'categories', 'products', 'bills', 'stock_movements', 'stock_receipts', 'sync_queue'],
    'readwrite'
  );

  // Only overwrite server-authoritative stores if no pending mutations conflict,
  // or merge pending local mutations cleanly on top
  const pendingQueue = (await reqToPromise(tx.objectStore('sync_queue').getAll())) as SyncQueueItem[];
  const pendingBillTx = new Set(pendingQueue.filter((q) => q.operation_type === 'COMPLETE_BILL').map((q) => q.client_tx_id));

  tx.objectStore('settings').put(snapshot.settings);

  const catStore = tx.objectStore('categories');
  catStore.clear();
  for (const c of snapshot.categories) catStore.put(c);

  const prodStore = tx.objectStore('products');
  if (pendingQueue.length === 0) {
    prodStore.clear();
  }
  for (const p of snapshot.products) {
    if (pendingQueue.length === 0) prodStore.put(p);
  }

  const billStore = tx.objectStore('bills');
  const existingBills = (await reqToPromise(billStore.getAll())) as BillWithItems[];
  billStore.clear();
  for (const b of snapshot.bills) billStore.put(b);
  for (const localBill of existingBills) {
    if (pendingBillTx.has(localBill.client_tx_id)) {
      billStore.put(localBill);
    }
  }

  const movStore = tx.objectStore('stock_movements');
  if (pendingQueue.length === 0) {
    movStore.clear();
    for (const m of snapshot.stockMovements) movStore.put(m);
  }

  const recStore = tx.objectStore('stock_receipts');
  if (pendingQueue.length === 0) {
    recStore.clear();
    for (const r of snapshot.stockReceipts) recStore.put(r);
  }

  await txDone(tx);
}

export async function getDraftCart(): Promise<DraftCartState> {
  const db = await openLocalDb();
  const tx = db.transaction('draft_cart', 'readonly');
  const existing = (await reqToPromise(tx.objectStore('draft_cart').get('active'))) as DraftCartState | undefined;
  return (
    existing ?? {
      id: 'active',
      items: [],
      discountType: 'none',
      discountValue: 0,
      paymentMethod: 'cash',
      updatedAt: new Date().toISOString(),
    }
  );
}

export async function saveDraftCart(cart: Omit<DraftCartState, 'id' | 'updatedAt'>): Promise<void> {
  const db = await openLocalDb();
  const tx = db.transaction('draft_cart', 'readwrite');
  tx.objectStore('draft_cart').put({
    id: 'active',
    ...cart,
    updatedAt: new Date().toISOString(),
  } satisfies DraftCartState);
  await txDone(tx);
}

export async function localUpsertCategory(input: { id?: string; name: string; is_active?: number }): Promise<Category> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['categories', 'sync_queue'], 'readwrite');
  const catStore = tx.objectStore('categories');
  const id = input.id || crypto.randomUUID();
  const existing = (await reqToPromise(catStore.get(id))) as Category | undefined;
  const cat: Category = {
    id,
    name: input.name.trim(),
    is_active: input.is_active === 0 ? 0 : 1,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  catStore.put(cat);

  const clientTxId = crypto.randomUUID();
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'UPSERT_CATEGORY',
    payload: cat as unknown as Record<string, unknown>,
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return cat;
}

export async function localUpsertProduct(
  input: Omit<Product, 'id' | 'version' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<Product> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'stock_movements', 'sync_queue'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const id = input.id || crypto.randomUUID();
  const existing = (await reqToPromise(prodStore.get(id))) as Product | undefined;

  const product: Product = {
    ...input,
    id,
    current_qty: existing ? existing.current_qty : Math.round(input.current_qty * 1000) / 1000,
    opening_stock_qty: existing ? existing.opening_stock_qty : Math.round((input.opening_stock_qty ?? input.current_qty) * 1000) / 1000,
    version: existing ? existing.version + 1 : 1,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  prodStore.put(product);

  if (!existing && product.current_qty !== 0) {
    tx.objectStore('stock_movements').put({
      id: crypto.randomUUID(),
      tx_id: `opening-${id}`,
      product_id: id,
      qty_change: product.current_qty,
      movement_type: 'opening',
      reference_type: 'product',
      reference_id: id,
      reason: 'Opening stock',
      device_id: deviceId,
      created_at: now,
      product_name: productLabel(product),
      unit: product.unit,
    } satisfies StockMovement);
  }

  const clientTxId = crypto.randomUUID();
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'UPSERT_PRODUCT',
    payload: {
      ...product,
      device_id: deviceId,
    } as unknown as Record<string, unknown>,
    expected_versions: existing ? { [id]: existing.version } : undefined,
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return product;
}

/**
 * Delete an item locally and queue the delete for the server. Items already on a bill or stock
 * receipt are archived instead (same rule as the server) so receipts and reports stay intact.
 * The server decides authoritatively; the next sync pull corrects the local copy if they differ.
 */
export async function localDeleteProduct(productId: string): Promise<'deleted' | 'archived'> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'bills', 'stock_receipts', 'stock_movements', 'sync_queue'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const product = (await reqToPromise(prodStore.get(productId))) as Product | undefined;
  if (!product) {
    await txDone(tx);
    return 'deleted';
  }

  const [bills, receipts] = await Promise.all([
    reqToPromise(tx.objectStore('bills').getAll()) as Promise<BillWithItems[]>,
    reqToPromise(tx.objectStore('stock_receipts').getAll()) as Promise<StockReceiptWithItems[]>,
  ]);
  const used =
    bills.some((b) => b.items?.some((i) => i.product_id === productId)) ||
    receipts.some((r) => r.items?.some((i) => i.product_id === productId));

  let outcome: 'deleted' | 'archived';
  if (used) {
    prodStore.put({ ...product, is_active: 0, version: product.version + 1, updated_at: now });
    outcome = 'archived';
  } else {
    prodStore.delete(productId);
    const movStore = tx.objectStore('stock_movements');
    const moves = (await reqToPromise(movStore.index('by_product_id').getAllKeys(productId))) as IDBValidKey[];
    for (const key of moves) movStore.delete(key);
    outcome = 'deleted';
  }

  const clientTxId = crypto.randomUUID();
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'DELETE_PRODUCT',
    payload: { id: productId },
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return outcome;
}

export async function localCompleteBillAtomic(params: {
  items: CartItem[];
  discountType: DiscountType;
  discountValue: number;
  paymentMethod: PaymentMethod;
  /** Leave the bill unpaid (credit sale). Needs a customer name. */
  onCredit?: boolean;
  customerName?: string;
  customerPhone?: string;
  allowOversell: boolean;
}): Promise<BillWithItems> {
  if (!params.items.length) throw new Error('Cart is empty.');
  const onCredit = Boolean(params.onCredit);
  const customerName = cleanCustomerName(params.customerName);
  const customerPhone = cleanCustomerPhone(params.customerPhone);
  if (onCredit && !customerName) throw new Error('Enter the customer name to leave this bill unpaid.');

  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const billId = crypto.randomUUID();
  const clientTxId = crypto.randomUUID();

  const tx = db.transaction(['products', 'bills', 'stock_movements', 'sync_queue', 'draft_cart'], 'readwrite');
  const prodStore = tx.objectStore('products');

  // Same numbering as the server: continue the day's sequence from the bills already on this device.
  const dayKey = now.slice(0, 10);
  const todaysBills = (await reqToPromise(
    tx.objectStore('bills').index('by_created_at').getAll(IDBKeyRange.bound(dayKey, `${dayKey}\uffff`)),
  )) as { receipt_number: string }[];
  const receiptNumber = nextReceiptNumber(now, todaysBills.map((b) => b.receipt_number));

  const expectedVersions: Record<string, number> = {};
  let subtotalPaisa = 0;
  const billItems = [];

  // Validate every line BEFORE writing anything. An error thrown halfway through would leave earlier
  // lines' stock deductions committed with no bill, because IndexedDB commits what was already queued.
  const reserved = new Map<string, number>();
  for (const line of params.items) {
    const prod = (await reqToPromise(prodStore.get(line.productId))) as Product | undefined;
    if (!prod) throw new Error(`${line.name} is no longer in the catalogue.`);
    const qty = Math.round(line.qty * 1000) / 1000;
    if (!(qty > 0)) throw new Error(`Invalid quantity for ${prod.name}.`);
    const total = Math.round(((reserved.get(prod.id) ?? 0) + qty) * 1000) / 1000;
    reserved.set(prod.id, total);
    if (prod.current_qty - total < 0 && !params.allowOversell) {
      throw new Error(`Insufficient stock for ${productLabel(prod)}: available ${prod.current_qty} ${prod.unit}.`);
    }
  }

  for (const line of params.items) {
    const prod = (await reqToPromise(prodStore.get(line.productId))) as Product | undefined;
    if (!prod) throw new Error(`Product ${line.name} is no longer in catalogue.`);

    const qty = Math.round(line.qty * 1000) / 1000;
    if (qty <= 0) throw new Error(`Invalid quantity for ${prod.name}.`);

    const nextQty = Math.round((prod.current_qty - qty) * 1000) / 1000;
    if (nextQty < 0 && !params.allowOversell) {
      throw new Error(`Insufficient stock for ${prod.name}: available ${prod.current_qty} ${prod.unit}.`);
    }

    expectedVersions[prod.id] = prod.version;

    const unitPricePaisa = prod.selling_price_paisa;
    const unitCostPaisa = prod.purchase_cost_paisa;
    const lineTotalPaisa = Math.round(unitPricePaisa * qty);
    const lineCostPaisa = Math.round(unitCostPaisa * qty);
    subtotalPaisa += lineTotalPaisa;

    const billItemId = crypto.randomUUID();
    billItems.push({
      id: billItemId,
      bill_id: billId,
      product_id: prod.id,
      product_name_snapshot: productLabel(prod),
      unit_snapshot: prod.unit,
      qty,
      unit_price_paisa: unitPricePaisa,
      unit_cost_paisa: unitCostPaisa,
      line_total_paisa: lineTotalPaisa,
      line_cost_paisa: lineCostPaisa,
    });

    prodStore.put({
      ...prod,
      current_qty: nextQty,
      version: prod.version + 1,
      updated_at: now,
    });

    tx.objectStore('stock_movements').put({
      id: crypto.randomUUID(),
      tx_id: `${clientTxId}:${billItemId}`,
      product_id: prod.id,
      qty_change: -qty,
      movement_type: 'sale',
      reference_type: 'bill',
      reference_id: billId,
      reason: `Sale ${receiptNumber}`,
      device_id: deviceId,
      created_at: now,
      product_name: productLabel(prod),
      unit: prod.unit,
    } satisfies StockMovement);
  }

  let discountPaisa = 0;
  if (params.discountType === 'fixed') {
    discountPaisa = Math.round(Math.max(0, params.discountValue) * 100);
  } else if (params.discountType === 'percent') {
    const pct = Math.min(100, Math.max(0, params.discountValue));
    discountPaisa = Math.round((subtotalPaisa * pct) / 100);
  }
  if (discountPaisa > subtotalPaisa) discountPaisa = subtotalPaisa;
  const totalPaisa = Math.max(0, subtotalPaisa - discountPaisa);

  const bill: BillWithItems = {
    id: billId,
    receipt_number: receiptNumber,
    client_tx_id: clientTxId,
    subtotal_paisa: subtotalPaisa,
    discount_type: params.discountType,
    discount_value: params.discountValue,
    discount_paisa: discountPaisa,
    total_paisa: totalPaisa,
    // While unpaid the real method is unknown; 'other' is a placeholder, as on the server.
    payment_method: onCredit ? 'other' : params.paymentMethod,
    payment_status: onCredit ? 'unpaid' : 'paid',
    customer_name: onCredit ? customerName : null,
    customer_phone: onCredit && customerPhone ? customerPhone : null,
    paid_at: onCredit ? null : now,
    status: 'completed',
    device_id: deviceId,
    created_at: now,
    voided_at: null,
    items: billItems,
    pending_sync: true,
  };

  tx.objectStore('bills').put(bill);
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'COMPLETE_BILL',
    payload: {
      id: billId,
      receipt_number: receiptNumber,
      items: billItems.map((bi) => ({
        product_id: bi.product_id,
        qty: bi.qty,
        unit_price_paisa: bi.unit_price_paisa,
      })),
      discount_type: params.discountType,
      discount_value: params.discountValue,
      payment_method: onCredit ? 'other' : params.paymentMethod,
      payment_status: onCredit ? 'unpaid' : 'paid',
      customer_name: onCredit ? customerName : undefined,
      customer_phone: onCredit && customerPhone ? customerPhone : undefined,
      created_at: now,
    },
    expected_versions: expectedVersions,
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  tx.objectStore('draft_cart').put({
    id: 'active',
    items: [],
    discountType: 'none',
    discountValue: 0,
    paymentMethod: 'cash',
    updatedAt: now,
  } satisfies DraftCartState);

  await txDone(tx);
  return bill;
}

export async function localPayBillAtomic(billId: string, amountPaisa: number, method: PaymentMethod): Promise<void> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['bills', 'sync_queue'], 'readwrite');
  const billStore = tx.objectStore('bills');
  const bill = (await reqToPromise(billStore.get(billId))) as BillWithItems | undefined;
  if (!bill) throw new Error('Bill not found.');

  const payment = { id: crypto.randomUUID(), amount_paisa: amountPaisa, method, paid_at: now };
  billStore.put(applyPayment(bill, payment));
  tx.objectStore('sync_queue').put({
    id: payment.id, client_tx_id: payment.id, device_id: deviceId, operation_type: 'PAY_BILL',
    payload: { bill_id: billId, payment }, created_at: now, attempts: 0, last_error: null,
  } satisfies SyncQueueItem);
  await txDone(tx);
}

export async function localEditBillAtomic(billId: string, edit: BillEdit, allowOversell: boolean): Promise<void> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const tx = db.transaction(['bills', 'products', 'sync_queue'], 'readwrite');
  const billStore = tx.objectStore('bills');
  const prodStore = tx.objectStore('products');
  const bill = (await reqToPromise(billStore.get(billId))) as BillWithItems | undefined;
  if (!bill) throw new Error('Bill not found.');

  const products = new Map(((await reqToPromise(prodStore.getAll())) as Product[]).map((p) => [p.id, p]));
  const { bill: updated, stock } = applyEdit(bill, edit, products);
  for (const s of stock) {
    const prod = products.get(s.product_id);
    if (!prod) continue;
    const qty = Math.round((prod.current_qty - s.delta) * 1000) / 1000;
    if (s.delta > 0 && qty < 0 && !allowOversell) {
      tx.abort();
      throw new Error(`Insufficient stock for ${prod.name}: only ${prod.current_qty} ${prod.unit} more available.`);
    }
    prodStore.put({ ...prod, current_qty: qty, version: prod.version + 1, updated_at: edit.edited_at });
  }
  billStore.put(updated);
  tx.objectStore('sync_queue').put({
    id: edit.edit_id, client_tx_id: edit.edit_id, device_id: deviceId, operation_type: 'EDIT_BILL',
    payload: { bill_id: billId, edit }, created_at: edit.edited_at, attempts: 0, last_error: null,
  } satisfies SyncQueueItem);
  await txDone(tx);
}

export async function localVoidBillAtomic(billId: string, reason: string): Promise<BillWithItems> {
  const cleanReason = reason.trim();
  if (!cleanReason) throw new Error('Void reason is required.');

  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['bills', 'products', 'stock_movements', 'sync_queue'], 'readwrite');
  const billStore = tx.objectStore('bills');
  const prodStore = tx.objectStore('products');

  const bill = (await reqToPromise(billStore.get(billId))) as BillWithItems | undefined;
  if (!bill) throw new Error('Bill not found.');
  if (bill.status === 'voided') return bill;

  const txId = `void-${billId}`;
  for (const item of bill.items) {
    const prod = (await reqToPromise(prodStore.get(item.product_id))) as Product | undefined;
    if (prod) {
      prodStore.put({
        ...prod,
        current_qty: Math.round((prod.current_qty + item.qty) * 1000) / 1000,
        version: prod.version + 1,
        updated_at: now,
      });
    }
    tx.objectStore('stock_movements').put({
      id: crypto.randomUUID(),
      tx_id: `${txId}:${item.id}`,
      product_id: item.product_id,
      qty_change: item.qty,
      movement_type: 'void_reversal',
      reference_type: 'bill',
      reference_id: billId,
      reason: `Void reversal (${bill.receipt_number}): ${cleanReason}`,
      device_id: deviceId,
      created_at: now,
      product_name: item.product_name_snapshot,
      unit: item.unit_snapshot,
    } satisfies StockMovement);
  }

  const updatedBill: BillWithItems = {
    ...bill,
    status: 'voided',
    voided_at: now,
    void_record: {
      id: crypto.randomUUID(),
      bill_id: billId,
      tx_id: txId,
      reason: cleanReason,
      voided_by: 'owner',
      created_at: now,
    },
  };
  billStore.put(updatedBill);

  const clientTxId = crypto.randomUUID();
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'VOID_BILL',
    payload: { bill_id: billId, reason: cleanReason },
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return updatedBill;
}

export async function localReceiveStockAtomic(params: {
  productId: string;
  qty: number;
  unitCostPaisa: number;
  supplierName: string;
  receivedAt: string;
  notes?: string;
}): Promise<StockReceiptWithItems> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const receiptId = crypto.randomUUID();
  const clientTxId = crypto.randomUUID();
  const qty = Math.round(params.qty * 1000) / 1000;
  const lineCostPaisa = Math.round(params.unitCostPaisa * qty);
  const receiptRef = `SR-${params.receivedAt.slice(0, 10).replace(/-/g, '')}-${receiptId.slice(0, 4).toUpperCase()}`;

  const tx = db.transaction(['products', 'stock_receipts', 'stock_movements', 'sync_queue'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const prod = (await reqToPromise(prodStore.get(params.productId))) as Product | undefined;
  if (!prod) throw new Error('Product not found.');

  const expectedVersions = { [prod.id]: prod.version };

  prodStore.put({
    ...prod,
    current_qty: Math.round((prod.current_qty + qty) * 1000) / 1000,
    purchase_cost_paisa: params.unitCostPaisa,
    version: prod.version + 1,
    updated_at: now,
  });

  const itemId = crypto.randomUUID();
  const receipt: StockReceiptWithItems = {
    id: receiptId,
    client_tx_id: clientTxId,
    receipt_ref: receiptRef,
    supplier_name: params.supplierName.trim(),
    received_at: params.receivedAt,
    notes: (params.notes || '').trim(),
    total_cost_paisa: lineCostPaisa,
    created_at: now,
    pending_sync: true,
    items: [
      {
        id: itemId,
        stock_receipt_id: receiptId,
        product_id: prod.id,
        qty,
        unit_cost_paisa: params.unitCostPaisa,
        line_cost_paisa: lineCostPaisa,
        product_name: productLabel(prod),
        unit: prod.unit,
      },
    ],
  };

  tx.objectStore('stock_receipts').put(receipt);
  tx.objectStore('stock_movements').put({
    id: crypto.randomUUID(),
    tx_id: `${clientTxId}:${itemId}`,
    product_id: prod.id,
    qty_change: qty,
    movement_type: 'stock_receipt',
    reference_type: 'stock_receipt',
    reference_id: receiptId,
    reason: `Incoming stock${params.supplierName.trim() ? ` from ${params.supplierName.trim()}` : ''} (${receiptRef})`,
    device_id: deviceId,
    created_at: params.receivedAt,
    product_name: productLabel(prod),
    unit: prod.unit,
  } satisfies StockMovement);

  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'RECEIVE_STOCK',
    payload: {
      id: receiptId,
      supplier_name: params.supplierName.trim(),
      received_at: params.receivedAt,
      notes: (params.notes || '').trim(),
      items: [{ product_id: prod.id, qty, unit_cost_paisa: params.unitCostPaisa }],
    },
    expected_versions: expectedVersions,
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return receipt;
}

export async function localVoidStockReceiptAtomic(receiptId: string, reason: string): Promise<StockReceiptWithItems> {
  const cleanReason = reason.trim();
  if (!cleanReason) throw new Error('A reason is required to cancel a stock receipt.');

  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['products', 'stock_receipts', 'stock_movements', 'sync_queue'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const recStore = tx.objectStore('stock_receipts');

  const receipt = (await reqToPromise(recStore.get(receiptId))) as StockReceiptWithItems | undefined;
  if (!receipt) throw new Error('Stock receipt not found.');
  if (receipt.voided_at) return receipt;

  const products = new Map<string, Product>();
  const lines = [];
  for (const item of receipt.items) {
    const prod = (await reqToPromise(prodStore.get(item.product_id))) as Product | undefined;
    if (prod) products.set(prod.id, prod);
    lines.push({
      label: prod ? productLabel(prod) : item.product_name || item.product_id,
      unit: prod?.unit ?? item.unit ?? '',
      received: item.qty,
      onHand: prod?.current_qty ?? 0,
    });
  }
  const blocker = receiptVoidBlocker(lines);
  if (blocker) {
    tx.abort();
    throw new Error(blocker);
  }

  const txId = `void-receipt-${receiptId}`;
  for (const item of receipt.items) {
    const prod = products.get(item.product_id);
    if (prod) {
      const updated = {
        ...prod,
        current_qty: Math.round((prod.current_qty - item.qty) * 1000) / 1000,
        version: prod.version + 1,
        updated_at: now,
      };
      prodStore.put(updated);
      products.set(prod.id, updated);
    }
    tx.objectStore('stock_movements').put({
      id: crypto.randomUUID(),
      tx_id: `${txId}:${item.id}`,
      product_id: item.product_id,
      qty_change: -item.qty,
      movement_type: 'void_reversal',
      reference_type: 'stock_receipt',
      reference_id: receiptId,
      reason: `Cancelled stock receipt (${receipt.receipt_ref}): ${cleanReason}`,
      device_id: deviceId,
      created_at: now,
      product_name: item.product_name,
      unit: item.unit,
    } satisfies StockMovement);
  }

  const updatedReceipt: StockReceiptWithItems = { ...receipt, voided_at: now, void_reason: cleanReason };
  recStore.put(updatedReceipt);

  const clientTxId = crypto.randomUUID();
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'VOID_STOCK_RECEIPT',
    payload: { receipt_id: receiptId, reason: cleanReason },
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return updatedReceipt;
}

export async function localAdjustStockAtomic(params: {
  productId: string;
  qtyChange: number;
  movementType: Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>;
  reason: string;
}): Promise<StockMovement> {
  const cleanReason = params.reason.trim();
  if (!cleanReason) throw new Error('Reason is required.');
  const qtyChange = Math.round(params.qtyChange * 1000) / 1000;
  if (qtyChange === 0) throw new Error('Quantity change must be non-zero.');

  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const clientTxId = crypto.randomUUID();
  const movementId = crypto.randomUUID();

  const tx = db.transaction(['products', 'stock_movements', 'sync_queue'], 'readwrite');
  const prodStore = tx.objectStore('products');
  const prod = (await reqToPromise(prodStore.get(params.productId))) as Product | undefined;
  if (!prod) throw new Error('Product not found.');

  const expectedVersions = { [prod.id]: prod.version };

  prodStore.put({
    ...prod,
    current_qty: Math.round((prod.current_qty + qtyChange) * 1000) / 1000,
    version: prod.version + 1,
    updated_at: now,
  });

  const movement: StockMovement = {
    id: movementId,
    tx_id: clientTxId,
    product_id: prod.id,
    qty_change: qtyChange,
    movement_type: params.movementType,
    reference_type: 'manual',
    reference_id: movementId,
    reason: cleanReason,
    device_id: deviceId,
    created_at: now,
    product_name: productLabel(prod),
    unit: prod.unit,
  };

  tx.objectStore('stock_movements').put(movement);
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'ADJUST_STOCK',
    payload: {
      product_id: prod.id,
      qty_change: qtyChange,
      movement_type: params.movementType,
      reason: cleanReason,
      created_at: now,
    },
    expected_versions: expectedVersions,
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return movement;
}

export async function localUpdateSettings(patch: Partial<BusinessSettings>): Promise<BusinessSettings> {
  const db = await openLocalDb();
  const deviceId = await getDeviceId();
  const now = new Date().toISOString();
  const tx = db.transaction(['settings', 'sync_queue'], 'readwrite');
  const current = ((await reqToPromise(tx.objectStore('settings').get(1))) as BusinessSettings | undefined) ?? DEFAULT_SETTINGS;
  const next: BusinessSettings = {
    ...current,
    ...patch,
    id: 1,
    currency: 'PKR',
    updated_at: now,
  };
  tx.objectStore('settings').put(next);

  const clientTxId = crypto.randomUUID();
  tx.objectStore('sync_queue').put({
    id: clientTxId,
    client_tx_id: clientTxId,
    device_id: deviceId,
    operation_type: 'UPDATE_SETTINGS',
    payload: next as unknown as Record<string, unknown>,
    created_at: now,
    attempts: 0,
    last_error: null,
  } satisfies SyncQueueItem);

  await txDone(tx);
  return next;
}

export async function removeSyncedQueueItems(clientTxIds: string[]): Promise<void> {
  if (!clientTxIds.length) return;
  const db = await openLocalDb();
  const tx = db.transaction('sync_queue', 'readwrite');
  const store = tx.objectStore('sync_queue');
  for (const id of clientTxIds) {
    store.delete(id);
  }
  await txDone(tx);
}

export async function markQueueItemFailed(clientTxId: string, errorMsg: string): Promise<number> {
  const db = await openLocalDb();
  const tx = db.transaction('sync_queue', 'readwrite');
  const store = tx.objectStore('sync_queue');
  const item = (await reqToPromise(store.get(clientTxId))) as SyncQueueItem | undefined;
  const attempts = (item?.attempts ?? 0) + 1;
  if (item) {
    store.put({
      ...item,
      attempts,
      last_error: errorMsg,
    });
  }
  await txDone(tx);
  return attempts;
}

export async function addConflicts(conflicts: SyncConflict[]): Promise<void> {
  if (!conflicts.length) return;
  const db = await openLocalDb();
  const tx = db.transaction('conflicts', 'readwrite');
  const store = tx.objectStore('conflicts');
  for (const c of conflicts) store.put(c);
  await txDone(tx);
}

export async function resolveConflictRecord(conflictId: string): Promise<void> {
  const db = await openLocalDb();
  const tx = db.transaction('conflicts', 'readwrite');
  const store = tx.objectStore('conflicts');
  const rec = (await reqToPromise(store.get(conflictId))) as SyncConflict | undefined;
  if (rec) {
    store.put({ ...rec, resolved: true });
  }
  await txDone(tx);
}
