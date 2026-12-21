export type ProductDisplayMode = 'image' | 'initials' | 'icon';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'other';
/** 'unpaid' = sold on credit and still owed. Older bills have no value and count as paid. */
export type PaymentStatus = 'paid' | 'unpaid';
export type DiscountType = 'none' | 'fixed' | 'percent';
export type BillStatus = 'completed' | 'voided';
export type MovementType =
  | 'opening'
  | 'sale'
  | 'void_reversal'
  | 'stock_receipt'
  | 'correction'
  | 'damaged'
  | 'expired'
  | 'adjustment';
export type ReceiptPaperSize = '58mm' | '80mm' | 'a4';
export type InventoryDisplayMode = 'row' | 'grid';

export interface Category {
  id: string;
  name: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  category_id: string | null;
  brand: string;
  size_label: string;
  description: string;
  image_url: string;
  display_mode: ProductDisplayMode;
  icon_or_initials: string;
  unit: string;
  purchase_cost_paisa: number;
  selling_price_paisa: number;
  current_qty: number;
  low_stock_threshold: number;
  opening_stock_qty: number;
  is_active: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface BusinessSettings {
  id: number;
  business_name: string;
  address: string;
  phone: string;
  receipt_footer: string;
  receipt_paper_size: ReceiptPaperSize;
  currency: string;
  default_display_mode: InventoryDisplayMode;
  default_low_stock_threshold: number;
  allow_oversell: number;
  updated_at: string;
}

export interface Bill {
  id: string;
  receipt_number: string;
  client_tx_id: string;
  subtotal_paisa: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_paisa: number;
  total_paisa: number;
  payment_method: PaymentMethod;
  payment_status?: PaymentStatus;
  customer_name?: string | null;
  customer_phone?: string | null;
  /** When the money was received. For credit bills this is the settlement time. */
  paid_at?: string | null;
  paid_paisa?: number;
  payments_json?: string;
  revision?: number;
  last_edit_id?: string | null;
  status: BillStatus;
  device_id: string;
  created_at: string;
  voided_at: string | null;
}

export interface BillItem {
  id: string;
  bill_id: string;
  product_id: string;
  product_name_snapshot: string;
  unit_snapshot: string;
  qty: number;
  unit_price_paisa: number;
  unit_cost_paisa: number;
  line_total_paisa: number;
  line_cost_paisa: number;
}

export interface VoidRecord {
  id: string;
  bill_id: string;
  tx_id: string;
  reason: string;
  voided_by: string;
  created_at: string;
}

export interface BillWithItems extends Bill {
  items: BillItem[];
  void_record?: VoidRecord | null;
  pending_sync?: boolean;
}

export interface StockReceipt {
  id: string;
  client_tx_id: string;
  receipt_ref: string;
  supplier_name: string;
  received_at: string;
  notes: string;
  total_cost_paisa: number;
  created_at: string;
  /** Set when the receipt was cancelled; the stock it added has been taken back off. */
  voided_at?: string | null;
  void_reason?: string;
}

export interface StockReceiptItem {
  id: string;
  stock_receipt_id: string;
  product_id: string;
  qty: number;
  unit_cost_paisa: number;
  line_cost_paisa: number;
}

export interface StockReceiptWithItems extends StockReceipt {
  items: Array<StockReceiptItem & { product_name?: string; unit?: string }>;
  pending_sync?: boolean;
}

export interface StockMovement {
  id: string;
  tx_id: string;
  product_id: string;
  qty_change: number;
  movement_type: MovementType;
  reference_type: string;
  reference_id: string;
  reason: string;
  device_id: string;
  created_at: string;
  product_name?: string;
  unit?: string;
}

export type SyncOperationType =
  | 'UPSERT_CATEGORY'
  | 'UPSERT_PRODUCT'
  | 'DELETE_PRODUCT'
  | 'COMPLETE_BILL'
  | 'VOID_BILL'
  | 'SETTLE_BILL'
  | 'PAY_BILL'
  | 'EDIT_BILL'
  | 'RECEIVE_STOCK'
  | 'VOID_STOCK_RECEIPT'
  | 'ADJUST_STOCK'
  | 'UPDATE_SETTINGS';

export interface SyncQueueItem {
  id: string;
  client_tx_id: string;
  device_id: string;
  operation_type: SyncOperationType;
  payload: Record<string, unknown>;
  expected_versions?: Record<string, number>;
  created_at: string;
  attempts: number;
  last_error: string | null;
}

export interface SyncConflict {
  id: string;
  client_tx_id: string;
  product_id: string;
  product_name: string;
  expected_qty_or_version: string;
  server_qty: number;
  details: string;
  detected_at: string;
  resolved: boolean;
}

export interface SessionInfo {
  id: string;
  device_label: string;
  ip_address: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface BackupRecord {
  id: string;
  backup_key: string;
  provider: 'backblaze_b2' | 'local_archive';
  size_bytes: number;
  checksum_sha256: string;
  encrypted: number;
  status: 'success' | 'failed' | 'verified';
  verified_at: string | null;
  error_message: string;
  created_at: string;
}

export interface AnalyticsData {
  range: {
    start: string;
    end: string;
  };
  salesOverview: {
    totalSalesPaisa: number;
    billCount: number;
    voidedCount: number;
    itemsSoldQty: number;
    /** Sold on credit in this period and still unpaid. */
    unpaidPaisa: number;
    unpaidCount: number;
    salesOverTime: Array<{ date: string; salesPaisa: number; bills: number }>;
  };
  profitOverview: {
    grossRevenuePaisa: number;
    cogsPaisa: number;
    discountsPaisa: number;
    grossProfitPaisa: number;
    grossMarginPercent: number;
    profitOverTime: Array<{
      date: string;
      revenuePaisa: number;
      cogsPaisa: number;
      grossProfitPaisa: number;
    }>;
  };
  productPerformance: {
    bestSelling: Array<{
      productId: string;
      productName: string;
      unit: string;
      qtySold: number;
      revenuePaisa: number;
      grossProfitPaisa: number;
    }>;
    topCategories: Array<{
      categoryId: string;
      categoryName: string;
      qtySold: number;
      revenuePaisa: number;
    }>;
  };
  inventoryOverview: {
    activeProducts: number;
    inactiveProducts: number;
    lowStockCount: number;
    outOfStockCount: number;
    lowStockItems: StockAlertItem[];
    outOfStockItems: StockAlertItem[];
    inventoryCostValuePaisa: number;
    inventoryRetailValuePaisa: number;
  };
}

/** One product that needs restocking, as listed in the Inventory Overview. */
export interface StockAlertItem {
  productId: string;
  label: string;
  sku: string;
  unit: string;
  qty: number;
  threshold: number;
}

export interface CartItem {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  qty: number;
  unitPricePaisa: number;
  unitCostPaisa: number;
  availableQty: number;
}
