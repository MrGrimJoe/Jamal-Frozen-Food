import type { BillEdit } from './shared/billMoney.ts';
import ChachooPage from './components/ChachooPage';
import { useChachooLedger } from './lib/useChachooLedger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AnalyticsPage } from './components/AnalyticsPage.tsx';
import { BillingPage } from './components/BillingPage.tsx';
import { CategoryModal } from './components/CategoryModal.tsx';
import { ConflictsModal } from './components/ConflictsModal.tsx';
import { DeleteProductDialog } from './components/DeleteProductDialog.tsx';
import { ItemsPage } from './components/ItemsPage.tsx';
import { readPersisted, usePersistentState, writePersisted } from './hooks/usePersistentState.ts';
import { ProductModal } from './components/ProductModal.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { AppNavigation, type AppSection } from './components/Sidebar.tsx';
import { StockManagementModal } from './components/StockManagementModal.tsx';
import { useOnlineStatus } from './hooks/usePWAInstall.ts';
import {
  getAllLocalData,
  getDraftCart,
  localAdjustStockAtomic,
  localCompleteBillAtomic,
  localDeleteProduct,
  localReceiveStockAtomic,
  localUpdateSettings,
  localUpsertCategory,
  localUpsertProduct,
  localVoidBillAtomic,
  localVoidStockReceiptAtomic,
  localPayBillAtomic,
  localEditBillAtomic,
  resolveConflictRecord,
  saveDraftCart,
} from './lib/indexedDb.ts';
import { runSyncCycle, type SyncStatus } from './lib/syncEngine.ts';
import { productLabel } from './shared/productLabel.ts';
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
} from './shared/types.ts';
import { EMPTY_CREDIT, type CreditDraft } from './shared/credit.ts';

const INITIAL_SETTINGS: BusinessSettings = {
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

export default function App() {
  const isOnline = useOnlineStatus();

  const [authChecking, setAuthChecking] = useState(true);
  const [authStatus, setAuthStatus] = useState<{ initialized: boolean; envPasswordActive: boolean }>({
    initialized: true,
    envPasswordActive: false,
  });
  // Token kept strictly in React memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [unlockedOffline, setUnlockedOffline] = useState(false);

  const [section, setSection] = useState<AppSection>('items');
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistentState<boolean>('sidebar:collapsed', false);

  const [settings, setSettings] = useState<BusinessSettings>(INITIAL_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [bills, setBills] = useState<BillWithItems[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [stockReceipts, setStockReceipts] = useState<StockReceiptWithItems[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);

  // Active Billing Cart persisted in IndexedDB
  const chachoo = useChachooLedger(products, stockMovements, stockReceipts, bills, authToken, isOnline);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  // Credit sale: leave the bill unpaid against a named customer. Not saved with the draft cart.
  const [credit, setCredit] = useState<CreditDraft>(EMPTY_CREDIT);

  // Synchronization State
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(isOnline ? 'online_synced' : 'offline');
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const syncingRef = useRef(false);

  // Modals
  const [productModal, setProductModal] = useState<{ open: boolean; product: Product | null }>({
    open: false,
    product: null,
  });
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [stockModal, setStockModal] = useState<{
    open: boolean;
    tab: 'receive' | 'adjust' | 'history';
    productId?: string;
  }>({ open: false, tab: 'receive' });
  const [conflictsModalOpen, setConflictsModalOpen] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    const names: Record<string, string> = { items: 'Items', billing: 'Billing', analytics: 'Analytics', chachoo: 'Chachoo', settings: 'Settings' };
    document.title = `${names[section] ?? 'Jamal Frozen Food'} · Jamal Frozen Food`;
  }, [section]);

  // A new screen always starts at the top, instead of inheriting the previous screen's scroll position.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [section]);

  // Tapping a push alert opens the right screen: ?go=stock (stock overview) or ?go=bills (sales).
  const handleDeepLink = useCallback((raw: string) => {
    try {
      const go = new URL(raw, window.location.origin).searchParams.get('go');
      if (go === 'stock') {
        writePersisted('analytics:tab', 'inventory');
        setSection('analytics');
      } else if (go === 'bills') {
        setSection('billing');
      }
    } catch {
      // Ignore malformed links.
    }
  }, []);

  useEffect(() => {
    if (window.location.search.includes('go=')) {
      handleDeepLink(window.location.href);
      window.history.replaceState(null, '', window.location.pathname);
    }
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'push-navigate' && typeof event.data.url === 'string') handleDeepLink(event.data.url);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [handleDeepLink]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 9000);
    return () => clearTimeout(t);
  }, [flash]);

  const isAuthenticated = Boolean(authToken) || unlockedOffline;

  // Check server auth initialization state on startup
  useEffect(() => {
    let active = true;
    const check = async () => {
      if (!navigator.onLine) {
        if (active) setAuthChecking(false);
        return;
      }
      try {
        const resp = await fetch('/api/auth/status');
        if (resp.ok) {
          const data = (await resp.json()) as {
            initialized: boolean;
            envPasswordActive: boolean;
          };
          if (active) setAuthStatus(data);
          // Reloading the page must not sign the owner out: trade the HttpOnly session cookie for a
          // fresh in-memory token. If there is no valid cookie this simply fails and the sign-in screen shows.
          if (data.initialized) {
            const resumed = await fetch('/api/auth/resume', { method: 'POST' }).catch(() => null);
            if (resumed?.ok) {
              const session = (await resumed.json()) as { token?: string };
              if (active && session.token) setAuthToken(session.token);
            }
          }
        }
      } catch {
        // Offline or server unreachable
      } finally {
        if (active) setAuthChecking(false);
      }
    };
    check();
    return () => {
      active = false;
    };
  }, []);

  const refreshFromIndexedDb = useCallback(async () => {
    const [local, draft] = await Promise.all([getAllLocalData(), getDraftCart()]);
    setSettings(local.settings);
    setCategories(local.categories);
    setProducts(local.products);
    setBills(local.bills);
    setStockMovements(local.stockMovements);
    setStockReceipts(local.stockReceipts);
    setConflicts(local.conflicts);
    setPendingCount(local.syncQueue.length);

    setCartItems(draft.items);
    setDiscountType(draft.discountType);
    setDiscountValue(draft.discountValue);
    setPaymentMethod(draft.paymentMethod);

    if (!navigator.onLine) {
      setSyncStatus('offline');
    } else if (local.syncQueue.length > 0 && !syncingRef.current) {
      setSyncStatus('pending');
    }
  }, []);

  const triggerSync = useCallback(async () => {
    if (syncingRef.current) return;
    if (!navigator.onLine) {
      setSyncStatus('offline');
      return;
    }
    if (!authToken) return;

    syncingRef.current = true;
    setSyncStatus('syncing');
    try {
      const summary = await runSyncCycle(authToken, navigator.onLine);
      if (summary.renewedToken) setAuthToken(summary.renewedToken);
      setSyncStatus(summary.status);
      setSyncError(summary.status === 'error' ? summary.lastError : null);
      setPendingCount(summary.pendingCount);
      if (summary.lastSyncedAt) setLastSyncedAt(summary.lastSyncedAt);
      await refreshFromIndexedDb();
      if (summary.newConflicts.length > 0) {
        setConflictsModalOpen(true);
      }
    } finally {
      syncingRef.current = false;
    }
  }, [authToken, refreshFromIndexedDb]);

  // Initial local load & foreground sync once authenticated
  useEffect(() => {
    if (!isAuthenticated) return;
    refreshFromIndexedDb().then(() => {
      if (navigator.onLine && authToken) {
        triggerSync();
      }
    });
  }, [isAuthenticated, authToken, refreshFromIndexedDb, triggerSync]);

  // Foreground connectivity and visibility sync fallback
  useEffect(() => {
    if (!isAuthenticated) return;
    if (!isOnline) {
      setSyncStatus('offline');
      return;
    }
    if (authToken) {
      triggerSync();
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && authToken) {
        triggerSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = setInterval(() => {
      if (navigator.onLine && authToken && pendingCount > 0) {
        triggerSync();
      }
    }, 30000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [isAuthenticated, isOnline, authToken, pendingCount, triggerSync]);

  const persistCart = useCallback(
    (
      nextItems: CartItem[],
      nextDiscountType = discountType,
      nextDiscountValue = discountValue,
      nextPayment = paymentMethod
    ) => {
      setCartItems(nextItems);
      setDiscountType(nextDiscountType);
      setDiscountValue(nextDiscountValue);
      setPaymentMethod(nextPayment);
      saveDraftCart({
        items: nextItems,
        discountType: nextDiscountType,
        discountValue: nextDiscountValue,
        paymentMethod: nextPayment,
      });
    },
    [discountType, discountValue, paymentMethod]
  );

  const handleAddToCart = useCallback(
    (product: Product): string | null => {
      const existing = cartItems.find((i) => i.productId === product.id);
      // Loose stock under 1 kg can still be added: start with whatever is left.
      const firstQty = product.unit === 'kg' && product.current_qty > 0 ? Math.min(1, product.current_qty) : 1;
      const nextQty = Math.round((existing ? existing.qty + 1 : firstQty) * 1000) / 1000;
      const allowOversell = settings.allow_oversell === 1;

      if (!allowOversell && (product.current_qty <= 0 || nextQty > product.current_qty)) {
        return `Insufficient stock for ${productLabel(product)}: available ${product.current_qty} ${product.unit}.`;
      }

      if (existing) {
        const updated = cartItems.map((i) =>
          i.productId === product.id
            ? {
                ...i,
                name: productLabel(product),
                qty: nextQty,
                unitPricePaisa: product.selling_price_paisa,
                unitCostPaisa: product.purchase_cost_paisa,
                availableQty: product.current_qty,
              }
            : i
        );
        persistCart(updated);
      } else {
        const added: CartItem = {
          productId: product.id,
          name: productLabel(product),
          sku: product.sku,
          unit: product.unit,
          qty: firstQty,
          unitPricePaisa: product.selling_price_paisa,
          unitCostPaisa: product.purchase_cost_paisa,
          availableQty: product.current_qty,
        };
        persistCart([...cartItems, added]);
      }
      return null;
    },
    [cartItems, settings.allow_oversell, persistCart]
  );

  const handleUpdateCartQty = useCallback(
    (productId: string, qty: number): string | null => {
      const prod = products.find((p) => p.id === productId);
      const allowOversell = settings.allow_oversell === 1;
      const cleanQty = Math.round(qty * 1000) / 1000;

      if (prod && !allowOversell && cleanQty > prod.current_qty) {
        return `Insufficient stock for ${productLabel(prod)}: available ${prod.current_qty} ${prod.unit}.`;
      }

      const updated = cartItems.map((i) =>
        i.productId === productId ? { ...i, qty: cleanQty } : i
      );
      persistCart(updated);
      return null;
    },
    [cartItems, products, settings.allow_oversell, persistCart]
  );

  const handleRemoveFromCart = useCallback(
    (productId: string) => {
      persistCart(cartItems.filter((i) => i.productId !== productId));
    },
    [cartItems, persistCart]
  );

  const handleClearCart = useCallback(() => {
    persistCart([], 'none', 0, 'cash');
    setCredit(EMPTY_CREDIT);
  }, [persistCart]);

  const handleCompleteBill = async (): Promise<BillWithItems> => {
    const completed = await localCompleteBillAtomic({
      items: cartItems,
      discountType,
      discountValue,
      paymentMethod,
      onCredit: credit.on,
      customerName: credit.name,
      customerPhone: credit.phone,
      allowOversell: settings.allow_oversell === 1,
    });
    setCredit(EMPTY_CREDIT);
    await refreshFromIndexedDb();
    triggerSync();
    return completed;
  };

  const handlePayBill = async (billId: string, amountPaisa: number, method: PaymentMethod) => {
    await localPayBillAtomic(billId, amountPaisa, method);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleEditBill = async (billId: string, edit: BillEdit) => {
    await localEditBillAtomic(billId, edit, settings.allow_oversell === 1);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleVoidBill = async (billId: string, reason: string) => {
    await localVoidBillAtomic(billId, reason);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleSaveProduct = async (
    data: Omit<Product, 'id' | 'version' | 'created_at' | 'updated_at'> & { id?: string }
  ) => {
    await localUpsertProduct(data);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleConfirmDelete = async (product: Product) => {
    const label = productLabel(product);
    const outcome = await localDeleteProduct(product.id);

    // A removed item must not stay on the active bill.
    if (cartItems.some((i) => i.productId === product.id)) {
      const remaining = cartItems.filter((i) => i.productId !== product.id);
      setCartItems(remaining);
      await saveDraftCart({ items: remaining, discountType, discountValue, paymentMethod });
    }

    setDeleteTarget(null);
    setProductModal({ open: false, product: null });
    await refreshFromIndexedDb();
    triggerSync();
    setFlash(
      outcome === 'deleted'
        ? `Deleted "${label}".`
        : `"${label}" appears on past bills, so it was archived instead of erased. Find it under Archived.`
    );
  };

  const handleSaveCategory = async (input: { id?: string; name: string; is_active?: number }) => {
    await localUpsertCategory(input);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleReceiveStock = async (params: {
    productId: string;
    qty: number;
    unitCostPaisa: number;
    supplierName: string;
    receivedAt: string;
    notes?: string;
  }) => {
    await localReceiveStockAtomic(params);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleVoidReceipt = async (receiptId: string, reason: string) => {
    await localVoidStockReceiptAtomic(receiptId, reason);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleAdjustStock = async (params: {
    productId: string;
    qtyChange: number;
    movementType: Extract<MovementType, 'correction' | 'damaged' | 'expired' | 'adjustment'>;
    reason: string;
  }) => {
    await localAdjustStockAtomic(params);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleSaveSettings = async (patch: Partial<BusinessSettings>) => {
    await localUpdateSettings(patch);
    await refreshFromIndexedDb();
    triggerSync();
  };

  const handleSignOut = async () => {
    if (authToken && isOnline) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    setAuthToken(null);
    setUnlockedOffline(false);
  };

  const cartSummary = useMemo(() => {
    let count = 0;
    let totalPaisa = 0;
    for (const i of cartItems) {
      count += i.qty;
      totalPaisa += Math.round(i.unitPricePaisa * i.qty);
    }
    return { count, totalPaisa };
  }, [cartItems]);

  const unresolvedConflictCount = useMemo(
    () => conflicts.filter((c) => !c.resolved).length,
    [conflicts]
  );

  if (authChecking) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center text-sm text-ink-3">
        Loading Jamal Frozen Food...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AuthScreen
        initialized={authStatus.initialized}
        envPasswordActive={authStatus.envPasswordActive}
        isOnline={isOnline}
        onAuthenticated={(token, offlineMode) => {
          if (offlineMode) {
            setUnlockedOffline(true);
            setAuthToken(null);
          } else {
            setAuthToken(token);
            setUnlockedOffline(false);
          }
          setSection('items');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-canvas flex flex-col md:flex-row">
      <AppNavigation
        activeSection={section}
        onNavigate={setSection}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        cartCount={cartSummary.count}
        cartTotalPaisa={cartSummary.totalPaisa}
        syncStatus={syncStatus}
        pendingCount={pendingCount}
        conflictCount={unresolvedConflictCount}
        onManualSync={triggerSync}
        onOpenConflicts={() => setConflictsModalOpen(true)}
        onSignOut={handleSignOut}
      />

      <main className="flex-1 flex flex-col min-w-0">
        {syncStatus === 'error' && (
          <div role="alert" className="flex items-center gap-3 bg-red-50 text-red-800 border-b border-red-200 px-4 py-2 text-[13px]">
            <span className="flex-1 min-w-0">
              Sync problem{pendingCount > 0 ? ` (${pendingCount} change${pendingCount === 1 ? '' : 's'} waiting)` : ''}:{' '}
              {syncError || 'could not reach the server'}
            </span>
            <button type="button" onClick={triggerSync} className="shrink-0 font-semibold underline">
              Retry
            </button>
          </div>
        )}
        {/* Keyed by section: switching screens remounts this wrapper and replays the short fade-in. */}
        <div key={section} className="page-enter flex-1 flex flex-col min-w-0">
        {section === 'items' && (
          <ItemsPage
            products={products}
            categories={categories}
            settings={settings}
            cartItems={cartItems}
            onAddToCart={handleAddToCart}
            onUpdateCartQty={handleUpdateCartQty}
            onRemoveFromCart={handleRemoveFromCart}
            onClearCart={handleClearCart}
            onOpenAddProduct={() => setProductModal({ open: true, product: null })}
            onOpenEditProduct={(p) => setProductModal({ open: true, product: p })}
            onRequestDelete={setDeleteTarget}
            onOpenCategories={() => setCategoryModalOpen(true)}
            onOpenStockManagement={(tab = 'receive', productId) =>
              setStockModal({ open: true, tab, productId })
            }
            onGoToBilling={() => setSection('billing')}
          />
        )}

        {section === 'billing' && (
          <BillingPage
            products={products}
            bills={bills}
            settings={settings}
            cartItems={cartItems}
            discountType={discountType}
            discountValue={discountValue}
            paymentMethod={paymentMethod}
            onAddToCart={handleAddToCart}
            onUpdateCartQty={handleUpdateCartQty}
            onRemoveFromCart={handleRemoveFromCart}
            onClearCart={handleClearCart}
            onChangeDiscount={(t, v) => persistCart(cartItems, t, v, paymentMethod)}
            onChangePaymentMethod={(m) => persistCart(cartItems, discountType, discountValue, m)}
            credit={credit}
            onChangeCredit={setCredit}
            onCompleteBill={handleCompleteBill}
            onPayBill={handlePayBill}
            onEditBill={handleEditBill}
            onVoidBill={handleVoidBill}
            onBackToItems={() => setSection('items')}
          />
        )}

        {section === 'analytics' && (
          <AnalyticsPage
            products={products}
            categories={categories}
            bills={bills}
            stockMovements={stockMovements}
            stockReceipts={stockReceipts}
            settings={settings}
            pendingSyncCount={pendingCount}
            isOnline={isOnline}
            authToken={authToken}
            onViewItems={(filter) => {
              const saved = readPersisted<{ category: string; brand: string; stock: string; showInactive: boolean }>(
                'items:filters',
                { category: 'all', brand: 'all', stock: 'all', showInactive: false }
              );
              writePersisted('items:filters', { ...saved, category: 'all', brand: 'all', stock: filter });
              setSection('items');
            }}
          />
        )}

        {section === 'chachoo' && <ChachooPage state={chachoo} />}

        {section === 'settings' && (
          <SettingsPage
            settings={settings}
            isOnline={isOnline}
            authToken={authToken}
            syncStatus={syncStatus}
            pendingSyncCount={pendingCount}
            lastSyncedAt={lastSyncedAt}
            conflicts={conflicts}
            onSaveSettings={handleSaveSettings}
            onManualSync={triggerSync}
            onResolveConflict={async (id) => {
              await resolveConflictRecord(id);
              await refreshFromIndexedDb();
            }}
            onAfterRestore={async () => {
              await triggerSync();
            }}
          />
        )}
        </div>
      </main>

      {productModal.open && (
        <ProductModal
          product={productModal.product}
          products={products}
          categories={categories}
          defaultLowStockThreshold={settings.default_low_stock_threshold}
          authToken={authToken}
          isOnline={isOnline}
          onClose={() => setProductModal({ open: false, product: null })}
          onSaveProduct={handleSaveProduct}
          onRequestDelete={setDeleteTarget}
          onCreateCategoryInline={async (name) => {
            const c = await localUpsertCategory({ name, is_active: 1 });
            await refreshFromIndexedDb();
            triggerSync();
            return c;
          }}
          onViewStockHistory={(productId) => {
            setProductModal({ open: false, product: null });
            setStockModal({ open: true, tab: 'history', productId });
          }}
        />
      )}

      {categoryModalOpen && (
        <CategoryModal
          categories={categories}
          products={products}
          onClose={() => setCategoryModalOpen(false)}
          onSaveCategory={handleSaveCategory}
        />
      )}

      {stockModal.open && (
        <StockManagementModal
          products={products}
          movements={stockMovements}
          stockReceipts={stockReceipts}
          initialTab={stockModal.tab}
          initialProductId={stockModal.productId}
          onClose={() => setStockModal({ open: false, tab: 'receive' })}
          onReceiveStock={handleReceiveStock}
          onVoidReceipt={handleVoidReceipt}
          onAdjustStock={handleAdjustStock}
        />
      )}

      {deleteTarget && (
        <DeleteProductDialog
          product={deleteTarget}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {flash && (
        <div
          role="status"
          className="no-print toast-enter fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] max-w-[92vw] md:max-w-md rounded-xl bg-inverse text-on-inverse text-sm px-4 py-3 shadow-xl flex items-start gap-3"
        >
          <span className="flex-1">{flash}</span>
          <button type="button" onClick={() => setFlash(null)} aria-label="Dismiss" className="text-slate-400 hover:text-white cursor-pointer">
            ×
          </button>
        </div>
      )}

      {conflictsModalOpen && (
        <ConflictsModal
          conflicts={conflicts}
          onClose={() => setConflictsModalOpen(false)}
          onResolve={async (id) => {
            await resolveConflictRecord(id);
            await refreshFromIndexedDb();
          }}
          onOpenStockAdjust={() => setStockModal({ open: true, tab: 'adjust' })}
        />
      )}
    </div>
  );
}
