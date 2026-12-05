import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileSpreadsheet,
  Info,
  Package,
  TrendingUp,
} from 'lucide-react';
import type {
  AnalyticsData,
  BillWithItems,
  BusinessSettings,
  Category,
  Product,
  StockMovement,
  StockReceiptWithItems,
} from '../shared/types.ts';
import { computeLocalAnalytics } from '../lib/analyticsLocal.ts';
import { formatPkr, formatQty, getDateRangePreset } from '../lib/currency.ts';

interface AnalyticsPageProps {
  products: Product[];
  categories: Category[];
  bills: BillWithItems[];
  stockMovements: StockMovement[];
  stockReceipts: StockReceiptWithItems[];
  settings: BusinessSettings;
  pendingSyncCount: number;
  isOnline: boolean;
  authToken: string | null;
}

type DatePreset = 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'custom';
type AnalyticsTab = 'sales' | 'profit' | 'products' | 'inventory';

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  products,
  categories,
  bills,
  stockMovements,
  stockReceipts,
  settings,
  pendingSyncCount,
  isOnline,
  authToken,
}) => {
  const [preset, setPreset] = useState<DatePreset>('last30');
  const [customStart, setCustomStart] = useState(() =>
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [tab, setTab] = useState<AnalyticsTab>('sales');
  const [serverAnalytics, setServerAnalytics] = useState<AnalyticsData | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const range = useMemo(() => {
    if (preset === 'custom') {
      const s = customStart ? new Date(`${customStart}T00:00:00`).toISOString() : new Date(0).toISOString();
      const e = customEnd ? new Date(`${customEnd}T23:59:59.999`).toISOString() : new Date().toISOString();
      return { start: s, end: e };
    }
    return getDateRangePreset(preset);
  }, [preset, customStart, customEnd]);

  useEffect(() => {
    let cancelled = false;
    if (isOnline && authToken && pendingSyncCount === 0) {
      fetch(
        `/api/analytics?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { analytics?: AnalyticsData } | null) => {
          if (!cancelled && d?.analytics) setServerAnalytics(d.analytics);
        })
        .catch(() => {
          if (!cancelled) setServerAnalytics(null);
        });
    } else {
      setServerAnalytics(null);
    }
    return () => {
      cancelled = true;
    };
  }, [isOnline, authToken, pendingSyncCount, range.start, range.end, bills.length]);

  const localAnalytics = useMemo(
    () => computeLocalAnalytics(bills, products, categories, range.start, range.end),
    [bills, products, categories, range.start, range.end]
  );

  const data = serverAnalytics ?? localAnalytics;

  const handleExportAllHistory = async () => {
    setExporting(true);
    setExportNote(null);
    try {
      let dataset = {
        generatedAt: new Date().toISOString(),
        isOfflineExport: true,
        pendingSyncCount,
        settings,
        categories,
        products,
        bills,
        stockMovements,
        stockReceipts,
      };

      if (isOnline && authToken && pendingSyncCount === 0) {
        const resp = await fetch('/api/export/history', {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (resp.ok) {
          const srv = await resp.json();
          dataset = {
            ...srv,
            isOfflineExport: false,
            pendingSyncCount: 0,
          };
        }
      }

      const { generateFullHistoryWorkbook } = await import('../lib/excelExport.ts');
      const blob = await generateFullHistoryWorkbook(dataset);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dateStr = new Date().toISOString().slice(0, 10);
      a.download = `jamal-frozen-food-history-${dateStr}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportNote(
        dataset.isOfflineExport
          ? `Exported locally stored records (${pendingSyncCount} pending sync).`
          : 'Exported synchronized server business history.'
      );
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const maxSalesPoint = Math.max(
    1,
    ...data.salesOverview.salesOverTime.map((d) => d.salesPaisa)
  );
  const maxProfitPoint = Math.max(
    1,
    ...data.profitOverview.profitOverTime.map((d) => Math.max(d.revenuePaisa, Math.abs(d.grossProfitPaisa)))
  );

  return (
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
      {/* Header & Date Filter Bar */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Analytics</h1>
            <p className="text-xs text-slate-500">
              {serverAnalytics
                ? 'Calculated from synchronized server transactions'
                : pendingSyncCount > 0
                  ? `Calculated from local records (${pendingSyncCount} pending sync)`
                  : 'Calculated from local transactions'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportAllHistory}
            disabled={exporting}
            className="min-h-[40px] px-4 rounded-lg bg-teal-700 text-white text-xs sm:text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>{exporting ? 'Generating XLSX...' : 'Export All History (.xlsx)'}</span>
          </button>
        </div>

        {exportNote && (
          <div className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 flex items-center gap-2">
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>{exportNote}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'last7', label: 'Last 7 days' },
                { id: 'last30', label: 'Last 30 days' },
                { id: 'thisMonth', label: 'This month' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                  preset === p.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-2 text-xs">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="min-h-[34px] px-2.5 border border-slate-300 rounded-lg bg-white"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-h-[34px] px-2.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          )}
        </div>

        {/* Analytics Section Tabs */}
        <div className="flex items-center gap-1 pt-1 border-t border-slate-100 overflow-x-auto">
          {(
            [
              { id: 'sales', label: 'Sales Overview' },
              { id: 'profit', label: 'Gross Profit' },
              { id: 'products', label: 'Product Performance' },
              { id: 'inventory', label: 'Inventory Overview' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap cursor-pointer ${
                tab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-5 max-w-6xl w-full mx-auto">
        {tab === 'sales' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Total Sales</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {formatPkr(data.salesOverview.totalSalesPaisa)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Completed Bills</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {data.salesOverview.billCount}
                </div>
                {data.salesOverview.voidedCount > 0 && (
                  <div className="mt-1 text-xs text-slate-500">
                    {data.salesOverview.voidedCount} voided excluded
                  </div>
                )}
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Quantity Sold</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {formatQty(data.salesOverview.itemsSoldQty)}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-bold text-slate-900">Sales Over Time</h2>
                <span className="text-xs text-slate-500">Daily net bill totals</span>
              </div>
              {data.salesOverview.salesOverTime.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No completed sales recorded in this date range.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.salesOverview.salesOverTime.map((pt) => {
                    const widthPct = Math.max(3, Math.round((pt.salesPaisa / maxSalesPoint) * 100));
                    return (
                      <div key={pt.date} className="grid grid-cols-12 items-center gap-3 text-xs">
                        <div className="col-span-3 sm:col-span-2 font-mono text-slate-600">
                          {pt.date}
                        </div>
                        <div className="col-span-5 sm:col-span-7 bg-slate-100 h-6 rounded-md overflow-hidden">
                          <div
                            className="bg-teal-700 h-full rounded-md transition-all"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-3 text-right font-mono font-semibold text-slate-900">
                          {formatPkr(pt.salesPaisa)} · {pt.bills}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'profit' && (
          <>
            <div className="rounded-xl border border-slate-200 bg-slate-100/80 px-4 py-3 flex items-start gap-2.5 text-xs text-slate-700">
              <Info className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <span>
                <strong>Gross Profit Notice:</strong> Calculated strictly from each bill item&apos;s
                recorded purchase cost at the time of sale. Gross profit is not net profit—operating
                expenses such as rent, electricity, freezer power, and salaries are not included.
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Gross Profit</div>
                <div
                  className={`mt-1.5 text-2xl font-bold font-mono ${
                    data.profitOverview.grossProfitPaisa >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {formatPkr(data.profitOverview.grossProfitPaisa)}
                </div>
                <div className="mt-1 text-xs font-mono text-slate-500">
                  Margin: {data.profitOverview.grossMarginPercent}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Cost of Goods Sold</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {formatPkr(data.profitOverview.cogsPaisa)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Discounts Given</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {formatPkr(data.profitOverview.discountsPaisa)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Collected Sales</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {formatPkr(data.profitOverview.grossRevenuePaisa)}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <TrendingUp className="w-4 h-4 text-teal-700" />
                <h2 className="text-sm font-bold text-slate-900">Gross Profit Over Time</h2>
              </div>
              {data.profitOverview.profitOverTime.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No completed sales in this date range to calculate gross profit.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.profitOverview.profitOverTime.map((pt) => {
                    const widthPct = Math.max(
                      3,
                      Math.round((Math.max(0, pt.grossProfitPaisa) / maxProfitPoint) * 100)
                    );
                    return (
                      <div key={pt.date} className="grid grid-cols-12 items-center gap-3 text-xs">
                        <div className="col-span-3 sm:col-span-2 font-mono text-slate-600">
                          {pt.date}
                        </div>
                        <div className="col-span-5 sm:col-span-6 bg-slate-100 h-6 rounded-md overflow-hidden">
                          <div
                            className="bg-emerald-600 h-full rounded-md"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        <div className="col-span-4 font-mono text-right text-slate-900">
                          <span className="font-semibold">{formatPkr(pt.grossProfitPaisa)}</span>
                          <span className="text-slate-500 hidden sm:inline">
                            {' '}
                            (COGS {formatPkr(pt.cogsPaisa)})
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'products' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Best-Selling Products</h2>
              </div>
              {data.productPerformance.bestSelling.length === 0 ? (
                <p className="text-sm text-slate-500 p-6 text-center">No sales recorded in range.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Product</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Qty Sold</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Revenue</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Gross Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.productPerformance.bestSelling.map((p) => (
                      <tr key={p.productId}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{p.productName}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-700">
                          {formatQty(p.qtySold)} {p.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900">
                          {formatPkr(p.revenuePaisa)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-emerald-700">
                          {formatPkr(p.grossProfitPaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Top Categories</h2>
              </div>
              {data.productPerformance.topCategories.length === 0 ? (
                <p className="text-sm text-slate-500 p-6 text-center">No category sales in range.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Category</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Qty Sold</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.productPerformance.topCategories.map((c) => (
                      <tr key={c.categoryId}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{c.categoryName}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-700">
                          {formatQty(c.qtySold)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900">
                          {formatPkr(c.revenuePaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {tab === 'inventory' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5" />
                  <span>Active Products</span>
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {data.inventoryOverview.activeProducts}
                </div>
                {data.inventoryOverview.inactiveProducts > 0 && (
                  <div className="mt-1 text-xs text-slate-500">
                    {data.inventoryOverview.inactiveProducts} deactivated
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-amber-700 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Low-Stock Products</span>
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-amber-700">
                  {data.inventoryOverview.lowStockCount}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-red-700 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Out-of-Stock Products</span>
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-red-700">
                  {data.inventoryOverview.outOfStockCount}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">Inventory Cost Value</div>
                <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
                  {formatPkr(data.inventoryOverview.inventoryCostValuePaisa)}
                </div>
                <div className="mt-1 text-xs font-mono text-slate-500">
                  Retail: {formatPkr(data.inventoryOverview.inventoryRetailValuePaisa)}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
