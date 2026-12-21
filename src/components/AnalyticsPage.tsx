import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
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
  StockAlertItem,
  StockMovement,
  StockReceiptWithItems,
} from '../shared/types.ts';
import { computeLocalAnalytics } from '../lib/analyticsLocal.ts';
import { computeInventoryOverview } from '../shared/inventoryStatus.ts';
import { usePersistentState } from '../hooks/usePersistentState.ts';
import { formatPkr, formatQty, getDateRangePreset } from '../lib/currency.ts';
import { useDisclosure } from '../hooks/useDisclosure.ts';
import { ExpandableDrawer } from './ExpandableDrawer.tsx';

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
  /** Jump to the Items page pre-filtered to low / out-of-stock products. */
  onViewItems?: (filter: 'low' | 'out') => void;
}

type DatePreset = 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'custom';
type AnalyticsTab = 'sales' | 'profit' | 'products' | 'inventory';

interface ChartPoint {
  date: string;
  primaryPaisa: number;
  secondaryLabel: string;
}

function formatCompactPkr(paisa: number): string {
  const rs = paisa / 100;
  if (Math.abs(rs) >= 1_000_000) return `${(rs / 1_000_000).toFixed(1)}M`;
  if (Math.abs(rs) >= 1_000) return `${(rs / 1_000).toFixed(rs >= 10_000 ? 0 : 1)}k`;
  return `${Math.round(rs)}`;
}

const ExpandableStatCard: React.FC<{
  label: React.ReactNode;
  value: React.ReactNode;
  valueClassName?: string;
  subline?: React.ReactNode;
  details: React.ReactNode;
}> = ({ label, value, valueClassName = 'text-ink', subline, details }) => {
  const { expanded, toggle: togglePin } = useDisclosure();
  return (
    <div
      onClick={togglePin}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          togglePin();
        }
      }}
      className={`bg-surface border rounded-xl p-4 transition-all cursor-pointer select-none ${
        expanded
          ? 'border-ink/[0.15] shadow-[0_6px_18px_-6px_rgba(11,18,32,0.1)]'
          : 'border-ink/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] hover:border-ink/[0.14]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium text-ink-3">{label}</div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
            expanded ? 'rotate-180 text-brand-ink' : ''
          }`}
        />
      </div>
      <div className={`mt-2 font-display text-[28px] leading-none font-bold ${valueClassName}`}>{value}</div>
      {/* The subline row is always reserved so cards in one row stay the same height. */}
      <div className="mt-2 text-xs text-ink-3 min-h-4">{subline}</div>
      <ExpandableDrawer expanded={expanded}>
        <div className="mt-3 pt-2.5 border-t border-slate-100 text-xs text-ink-3 space-y-1">
          {details}
        </div>
      </ExpandableDrawer>
    </div>
  );
};

const StockAlertList: React.FC<{
  title: string;
  tone: 'red' | 'amber';
  items: StockAlertItem[];
  emptyText: string;
  onViewItems?: () => void;
}> = ({ title, tone, items, emptyText, onViewItems }) => {
  const text = tone === 'red' ? 'text-red-700' : 'text-amber-700';
  const chip = tone === 'red' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700';
  return (
    <section
      aria-label={title}
      className="bg-surface border border-ink/[0.07] rounded-2xl shadow-[0_1px_2px_rgba(11,18,32,0.03)] overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className={`text-[13px] font-semibold ${text}`}>{title}</h3>
          <span className={`text-[11px] tabular-nums font-semibold px-2 py-0.5 rounded-full ${chip}`}>{items.length}</span>
        </div>
        {onViewItems && items.length > 0 && (
          <button
            type="button"
            onClick={onViewItems}
            className="text-xs font-semibold text-brand-ink hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            View in Items <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-ink-3 p-5 text-center">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
          {items.map((i) => (
            <li key={i.productId} className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-ink truncate">{i.label}</div>
                <div className="text-[11.5px] text-ink-3 font-mono truncate">{i.sku}</div>
              </div>
              <div className="text-right shrink-0">
                <div className={`text-[13px] tabular-nums font-semibold ${text}`}>
                  {i.qty <= 0 ? 'Out' : `${formatQty(i.qty)} ${i.unit}`}
                </div>
                <div className="text-[11px] text-ink-3">Reorder at {formatQty(i.threshold)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

const ExpandableProductPerfRow: React.FC<{
  item: AnalyticsData['productPerformance']['bestSelling'][number];
  totalSalesPaisa: number;
}> = ({ item: p, totalSalesPaisa }) => {
  const { expanded, toggle: togglePin } = useDisclosure();
  const avgUnitPrice = p.qtySold > 0 ? Math.round(p.revenuePaisa / p.qtySold) : 0;
  const marginPct =
    p.revenuePaisa > 0 ? Math.round((p.grossProfitPaisa / p.revenuePaisa) * 100) : 0;
  const sharePct =
    totalSalesPaisa > 0 ? Math.round((p.revenuePaisa / totalSalesPaisa) * 1000) / 10 : 0;

  return (
    <div className="hover:bg-slate-50/70 transition-colors">
      <button
        type="button"
        onClick={togglePin}
        className="w-full py-2.5 px-4 grid grid-cols-12 items-center gap-2 text-left text-xs cursor-pointer"
      >
        <div className="col-span-5 font-medium text-ink flex items-center gap-1.5 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-brand-ink' : ''
            }`}
          />
          <span className="truncate">{p.productName}</span>
        </div>
        <div className="col-span-2 text-right tabular-nums text-ink-2">
          {formatQty(p.qtySold)} {p.unit}
        </div>
        <div className="col-span-3 text-right tabular-nums font-semibold text-ink">
          {formatPkr(p.revenuePaisa)}
        </div>
        <div className="col-span-2 text-right tabular-nums text-emerald-700 font-semibold">
          {formatPkr(p.grossProfitPaisa)}
        </div>
      </button>
      <ExpandableDrawer expanded={expanded}>
        <div className="px-4 pb-3">
          <div className="rounded-xl bg-canvas border border-ink/[0.05] px-3 py-2 grid grid-cols-3 gap-2 text-[11px]">
            <div>
              <span className="text-ink-3 block">Avg selling price</span>
              <span className="tabular-nums font-semibold text-ink">
                {formatPkr(avgUnitPrice)} / {p.unit}
              </span>
            </div>
            <div>
              <span className="text-ink-3 block">Gross margin</span>
              <span className="tabular-nums font-semibold text-emerald-700">{marginPct}%</span>
            </div>
            <div>
              <span className="text-ink-3 block">Share of Sales</span>
              <span className="tabular-nums font-semibold text-ink">{sharePct}%</span>
            </div>
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

const ExpandableCategoryRow: React.FC<{
  category: AnalyticsData['productPerformance']['topCategories'][number];
  totalSalesPaisa: number;
}> = ({ category: c, totalSalesPaisa }) => {
  const { expanded, toggle: togglePin } = useDisclosure();
  const sharePct =
    totalSalesPaisa > 0 ? Math.round((c.revenuePaisa / totalSalesPaisa) * 1000) / 10 : 0;

  return (
    <div className="hover:bg-slate-50/70 transition-colors">
      <button
        type="button"
        onClick={togglePin}
        className="w-full py-2.5 px-4 grid grid-cols-12 items-center gap-2 text-left text-xs cursor-pointer"
      >
        <div className="col-span-6 font-medium text-ink flex items-center gap-1.5 min-w-0">
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-brand-ink' : ''
            }`}
          />
          <span className="truncate">{c.categoryName}</span>
        </div>
        <div className="col-span-3 text-right tabular-nums text-ink-2">
          {formatQty(c.qtySold)}
        </div>
        <div className="col-span-3 text-right tabular-nums font-semibold text-ink">
          {formatPkr(c.revenuePaisa)}
        </div>
      </button>
      <ExpandableDrawer expanded={expanded}>
        <div className="px-4 pb-3">
          <div className="rounded-xl bg-canvas border border-ink/[0.05] px-3 py-2 flex items-center justify-between text-[11px]">
            <span className="text-ink-3">Revenue contribution</span>
            <span className="tabular-nums font-semibold text-ink">{sharePct}% of period sales</span>
          </div>
        </div>
      </ExpandableDrawer>
    </div>
  );
};

const MetricBarChart: React.FC<{
  points: ChartPoint[];
  accentHex: string;
  hoverHex: string;
  emptyText: string;
  metricLabel: string;
}> = ({ points, accentHex, hoverHex, emptyText, metricLabel }) => {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  // The chart is drawn at the real pixel width of its panel so it never letterboxes.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(680);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setMeasuredWidth(Math.floor(el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [points.length]);

  if (points.length === 0) {
    return <p className="text-sm text-ink-3 py-10 text-center">{emptyText}</p>;
  }

  const maxVal = Math.max(100, ...points.map((p) => Math.max(0, p.primaryPaisa)));
  const activePoint =
    activeIndex !== null && points[activeIndex]
      ? points[activeIndex]
      : points[points.length - 1];

  const width = Math.max(440, measuredWidth);
  const height = 220;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const slotW = plotW / points.length;
  const barW = Math.min(34, Math.max(8, slotW * 0.58));
  const labelStride = Math.max(1, Math.ceil(points.length / 7));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-canvas border border-ink/[0.05] text-xs">
        <div className="flex items-center gap-2 text-ink-3">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: accentHex }}
          />
          <span className="tabular-nums font-medium text-ink">{activePoint.date}</span>
          <span>·</span>
          <span>{activePoint.secondaryLabel}</span>
        </div>
        <div className="tabular-nums font-bold text-ink">
          {metricLabel}: {formatPkr(activePoint.primaryPaisa)}
        </div>
      </div>

      <div ref={wrapRef} className="w-full overflow-x-auto">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block select-none"
          role="img"
          aria-label={`${metricLabel} bar chart`}
          onMouseLeave={() => setActiveIndex(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padTop + plotH * (1 - ratio);
            const val = Math.round(maxVal * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className={ratio === 0 ? 'stroke-slate-300' : 'stroke-slate-200'}
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-500"
                  fontSize="11"
                  fontFamily="var(--tabular-nums)"
                >
                  {formatCompactPkr(val)}
                </text>
              </g>
            );
          })}

          {points.map((pt, idx) => {
            const val = Math.max(0, pt.primaryPaisa);
            const barH = val > 0 ? Math.max(4, (val / maxVal) * plotH) : 2;
            const xCenter = padLeft + slotW * idx + slotW / 2;
            const x = xCenter - barW / 2;
            const y = padTop + plotH - barH;
            const isActive = activeIndex === idx;
            const showXLabel =
              idx === 0 || idx === points.length - 1 || idx % labelStride === 0;

            return (
              <g
                key={pt.date}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => setActiveIndex(idx)}
                onFocus={() => setActiveIndex(idx)}
                tabIndex={0}
                className="outline-none cursor-pointer"
              >
                <rect
                  x={padLeft + slotW * idx}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill="transparent"
                />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={4}
                  style={{ fill: isActive ? hoverHex : accentHex }}
                  opacity={activeIndex !== null && !isActive ? 0.55 : 1}
                />
                {showXLabel && (
                  <text
                    x={xCenter}
                    y={height - 8}
                    textAnchor="middle"
                    className={isActive ? 'fill-ink' : 'fill-slate-500'}
                    fontWeight={isActive ? '600' : '400'}
                    fontSize="11"
                    fontFamily="var(--tabular-nums)"
                  >
                    {pt.date.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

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
  onViewItems,
}) => {
  // Persisted: this page is unmounted when you switch sections, which used to reset the range and tab.
  const [preset, setPreset] = usePersistentState<DatePreset>('analytics:preset', 'last30');
  const [customStart, setCustomStart] = usePersistentState<string>('analytics:customStart', () =>
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [customEnd, setCustomEnd] = usePersistentState<string>('analytics:customEnd', () =>
    new Date().toISOString().slice(0, 10)
  );
  const [tab, setTab] = usePersistentState<AnalyticsTab>('analytics:tab', 'sales');
  const [serverAnalytics, setServerAnalytics] = useState<{ key: string; data: AnalyticsData } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  // Presets like "Today" are relative to now; recompute when the calendar day rolls over.
  const dayKey = new Date().toDateString();

  const range = useMemo(() => {
    if (preset === 'custom') {
      // A cleared or half-typed date input gives '' or an invalid Date; toISOString() on that throws
      // and used to crash the whole page. Fall back safely and keep start <= end.
      let from = customStart;
      let to = customEnd;
      if (from && to && from > to) [from, to] = [to, from];
      const parse = (day: string, time: string, fallback: Date) => {
        if (!day) return fallback.toISOString();
        const d = new Date(`${day}T${time}`);
        return Number.isNaN(d.getTime()) ? fallback.toISOString() : d.toISOString();
      };
      return {
        start: parse(from, '00:00:00', new Date(0)),
        end: parse(to, '23:59:59.999', new Date()),
      };
    }
    return getDateRangePreset(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customStart, customEnd, dayKey]);

  const rangeKey = `${range.start}|${range.end}`;

  useEffect(() => {
    let cancelled = false;
    if (isOnline && authToken && pendingSyncCount === 0) {
      fetch(
        `/api/analytics?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { analytics?: AnalyticsData } | null) => {
          if (cancelled) return;
          // Tag the result with the range it belongs to; a failed request clears it instead of
          // leaving the previous range's numbers on screen.
          setServerAnalytics(d?.analytics ? { key: rangeKey, data: d.analytics } : null);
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
  }, [isOnline, authToken, pendingSyncCount, rangeKey, range.start, range.end, bills.length]);

  const localAnalytics = useMemo(
    () => computeLocalAnalytics(bills, products, categories, range.start, range.end),
    [bills, products, categories, range.start, range.end]
  );

  // Stock levels are not date-range data and change without any new bill (receiving stock, edits),
  // so always compute them from the live product list instead of a cached server response.
  const inventoryOverview = useMemo(() => computeInventoryOverview(products), [products]);

  const data = useMemo<AnalyticsData>(() => {
    const base = serverAnalytics && serverAnalytics.key === rangeKey ? serverAnalytics.data : localAnalytics;
    return { ...base, inventoryOverview };
  }, [serverAnalytics, rangeKey, localAnalytics, inventoryOverview]);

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

  const salesChartPoints: ChartPoint[] = useMemo(
    () =>
      data.salesOverview.salesOverTime.map((pt) => ({
        date: pt.date,
        primaryPaisa: pt.salesPaisa,
        secondaryLabel: `${pt.bills} bill${pt.bills === 1 ? '' : 's'}`,
      })),
    [data.salesOverview.salesOverTime]
  );

  const profitChartPoints: ChartPoint[] = useMemo(
    () =>
      data.profitOverview.profitOverTime.map((pt) => ({
        date: pt.date,
        primaryPaisa: pt.grossProfitPaisa,
        secondaryLabel: `COGS ${formatPkr(pt.cogsPaisa)}`,
      })),
    [data.profitOverview.profitOverTime]
  );

  const avgBillPaisa =
    data.salesOverview.billCount > 0
      ? Math.round(data.salesOverview.totalSalesPaisa / data.salesOverview.billCount)
      : 0;

  return (
    <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
      {/* Analytics header and date filter */}
      <div className="md:sticky md:top-0 z-20 bg-surface border-b border-ink/[0.07] px-4 sm:px-[max(1.5rem,calc((100%_-_72rem)/2_+_1.5rem))] py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-bold text-ink">Analytics</h1>
            <p className="text-xs text-ink-3">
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
            aria-label="Export history (.xlsx)"
            className="min-h-[44px] sm:min-h-[40px] min-w-[44px] px-3 sm:px-4 rounded-xl bg-brand text-white text-xs sm:text-[13px] font-semibold hover:bg-brand-strong disabled:opacity-50 active:scale-[0.985] transition-all flex items-center justify-center gap-2 whitespace-nowrap shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">{exporting ? 'Generating XLSX…' : 'Export history (.xlsx)'}</span>
            {exporting && <span className="sm:hidden">…</span>}
          </button>
        </div>

        {exportNote && (
          <div className="text-xs text-brand-ink bg-teal-50 border border-teal-200/80 rounded-xl px-3.5 py-2 flex items-center gap-2">
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>{exportNote}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-0.5 p-0.5 bg-rail rounded-xl max-w-full overflow-x-auto [scrollbar-width:none] sm:flex-wrap">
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
                className={`min-h-[36px] sm:min-h-[30px] px-3 sm:px-2.5 rounded-[9px] text-xs shrink-0 font-medium whitespace-nowrap transition-all cursor-pointer ${
                  preset === p.id
                    ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(11,18,32,0.06)]'
                    : 'text-ink-3 hover:text-ink'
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
                className="min-h-[34px] px-2.5 border border-ink/[0.1] rounded-lg bg-surface text-ink"
              />
              <span className="text-ink-3">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-h-[34px] px-2.5 border border-ink/[0.1] rounded-lg bg-surface text-ink"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 pt-2 border-t border-slate-100 overflow-x-auto">
          {(
            [
              { id: 'sales', label: 'Sales overview' },
              { id: 'profit', label: 'Gross profit' },
              { id: 'products', label: 'Product performance' },
              { id: 'inventory', label: 'Inventory overview' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[34px] px-3.5 rounded-xl text-xs sm:text-[13px] font-medium whitespace-nowrap transition-all cursor-pointer ${
                tab === t.id
                  ? 'bg-inverse text-on-inverse shadow-xs'
                  : 'text-ink-3 hover:bg-rail hover:text-ink'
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-start">
              <ExpandableStatCard
                label="Total sales"
                value={formatPkr(data.salesOverview.totalSalesPaisa)}
                details={
                  <>
                    <div>Average bill: <span className="tabular-nums font-semibold text-ink">{formatPkr(avgBillPaisa)}</span></div>
                    <div>Discounts applied: <span className="tabular-nums">{formatPkr(data.profitOverview.discountsPaisa)}</span></div>
                  </>
                }
              />
              <ExpandableStatCard
                label="Completed bills"
                value={data.salesOverview.billCount}
                subline={
                  data.salesOverview.voidedCount > 0
                    ? `${data.salesOverview.voidedCount} voided excluded`
                    : undefined
                }
                details={
                  <>
                    <div>Active days in period: <span className="tabular-nums font-semibold text-ink">{data.salesOverview.salesOverTime.length}</span></div>
                    <div>Voided bills: <span className="tabular-nums">{data.salesOverview.voidedCount}</span></div>
                  </>
                }
              />
              <ExpandableStatCard
                label="Unpaid (on credit)"
                value={formatPkr(data.salesOverview.unpaidPaisa)}
                valueClassName={data.salesOverview.unpaidPaisa > 0 ? 'text-amber-700' : ''}
                subline={
                  data.salesOverview.unpaidCount > 0
                    ? `${data.salesOverview.unpaidCount} bill${data.salesOverview.unpaidCount === 1 ? '' : 's'} not yet paid`
                    : 'Nothing owed'
                }
                details={
                  <div>
                    Credit sales from this period that are still unpaid. They are already included in total sales.
                    Collect them from Billing, Bill history.
                  </div>
                }
              />
              <ExpandableStatCard
                label="Quantity sold"
                value={formatQty(data.salesOverview.itemsSoldQty)}
                details={
                  <>
                    <div>Avg units per bill: <span className="tabular-nums font-semibold text-ink">{data.salesOverview.billCount > 0 ? formatQty(data.salesOverview.itemsSoldQty / data.salesOverview.billCount) : '0'}</span></div>
                    <div>Distinct products sold: <span className="tabular-nums">{data.productPerformance.bestSelling.length}</span></div>
                  </>
                }
              />
            </div>

            <div className="bg-surface border border-ink/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-display text-sm font-bold text-ink">Sales over time</h2>
                  <p className="text-xs text-ink-3 mt-0.5">Daily net bill totals (hover or tap bars to inspect)</p>
                </div>
              </div>
              <MetricBarChart
                points={salesChartPoints}
                accentHex="var(--c-brand)"
                hoverHex="var(--c-brand-strong)"
                emptyText="No completed sales recorded in this date range."
                metricLabel="Sales"
              />
            </div>
          </>
        )}

        {tab === 'profit' && (
          <>
            <div className="rounded-2xl border border-ink/[0.07] bg-surface px-4 py-3 flex items-start gap-2.5 text-xs text-ink-2">
              <Info className="w-4 h-4 text-brand-ink shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                <strong>Gross profit notice:</strong> Calculated strictly from each bill item&apos;s
                recorded purchase cost at the time of sale. Gross profit is not net profit—operating
                expenses such as rent, freezer power, and salaries are not included.
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 items-start">
              <ExpandableStatCard
                label="Gross profit"
                value={formatPkr(data.profitOverview.grossProfitPaisa)}
                valueClassName={data.profitOverview.grossProfitPaisa >= 0 ? 'text-emerald-700' : 'text-red-700'}
                subline={<span className="tabular-nums">Margin: {data.profitOverview.grossMarginPercent}%</span>}
                details={
                  <div>Revenue minus COGS across {data.salesOverview.billCount} completed bill(s).</div>
                }
              />
              <ExpandableStatCard
                label="Cost of Goods Sold"
                value={formatPkr(data.profitOverview.cogsPaisa)}
                details={
                  <div>Historical purchase cost snapshot summed across all sold bill lines.</div>
                }
              />
              <ExpandableStatCard
                label="Discounts given"
                value={formatPkr(data.profitOverview.discountsPaisa)}
                details={
                  <div>Total fixed &amp; percentage bill discounts deducted from gross subtotal.</div>
                }
              />
              <ExpandableStatCard
                label="Net sales"
                value={formatPkr(data.profitOverview.grossRevenuePaisa)}
                details={
                  <div>Revenue after discounts across completed bills, including bills still unpaid.</div>
                }
              />
            </div>

            <div className="bg-surface border border-ink/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <TrendingUp className="w-4 h-4 text-brand-ink" />
                <h2 className="font-display text-sm font-bold text-ink">
                  Gross profit over time
                </h2>
              </div>
              <MetricBarChart
                points={profitChartPoints}
                accentHex="var(--color-emerald-600, #059669)"
                hoverHex="var(--color-emerald-700, #047857)"
                emptyText="No completed sales in this date range to calculate gross profit."
                metricLabel="Gross profit"
              />
            </div>
          </>
        )}

        {tab === 'products' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <div className="bg-surface border border-ink/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-ink">
                  Best-selling products
                </h2>
                <span className="text-[11px] text-ink-3">Select a row for details</span>
              </div>
              {data.productPerformance.bestSelling.length === 0 ? (
                <p className="text-sm text-ink-3 p-6 text-center">No sales recorded in range.</p>
              ) : (
                <div>
                  <div className="bg-subtle border-b border-slate-100 px-4 py-2 grid grid-cols-12 gap-2 text-[11px] font-semibold text-ink-3">
                    <div className="col-span-5">Product</div>
                    <div className="col-span-2 text-right">Qty</div>
                    <div className="col-span-3 text-right">Revenue</div>
                    <div className="col-span-2 text-right">Profit</div>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {data.productPerformance.bestSelling.map((p) => (
                      <ExpandableProductPerfRow
                        key={p.productId}
                        item={p}
                        totalSalesPaisa={data.salesOverview.totalSalesPaisa}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="bg-surface border border-ink/[0.07] shadow-[0_1px_2px_rgba(11,18,32,0.03)] rounded-2xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-ink">Top categories</h2>
                <span className="text-[11px] text-ink-3">Select a row for details</span>
              </div>
              {data.productPerformance.topCategories.length === 0 ? (
                <p className="text-sm text-ink-3 p-6 text-center">No category sales in range.</p>
              ) : (
                <div>
                  <div className="bg-subtle border-b border-slate-100 px-4 py-2 grid grid-cols-12 gap-2 text-[11px] font-semibold text-ink-3">
                    <div className="col-span-6">Category</div>
                    <div className="col-span-3 text-right">Qty sold</div>
                    <div className="col-span-3 text-right">Revenue</div>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {data.productPerformance.topCategories.map((c) => (
                      <ExpandableCategoryRow
                        key={c.categoryId}
                        category={c}
                        totalSalesPaisa={data.salesOverview.totalSalesPaisa}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'inventory' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 items-start">
              <ExpandableStatCard
                label={
                  <span className="flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5" />
                    <span>Active products</span>
                  </span>
                }
                value={data.inventoryOverview.activeProducts}
                subline={
                  data.inventoryOverview.inactiveProducts > 0
                    ? `${data.inventoryOverview.inactiveProducts} deactivated`
                    : undefined
                }
                details={
                  <div>Total catalog items: <span className="tabular-nums font-semibold text-ink">{data.inventoryOverview.activeProducts + data.inventoryOverview.inactiveProducts}</span></div>
                }
              />

              <ExpandableStatCard
                label={
                  <span className="flex items-center gap-1.5 text-amber-700">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Low-Stock Products</span>
                  </span>
                }
                value={data.inventoryOverview.lowStockCount}
                valueClassName="text-amber-700"
                details={
                  <div>Active products at or below their configured reorder threshold (excluding zero-stock items).</div>
                }
              />

              <ExpandableStatCard
                label={
                  <span className="flex items-center gap-1.5 text-red-700">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Out-of-Stock Products</span>
                  </span>
                }
                value={data.inventoryOverview.outOfStockCount}
                valueClassName="text-red-700"
                details={
                  <div>Active products with zero remaining stock; billing is blocked unless oversell override is enabled.</div>
                }
              />

              <ExpandableStatCard
                label="Inventory cost value"
                value={formatPkr(data.inventoryOverview.inventoryCostValuePaisa)}
                subline={<span className="tabular-nums">Retail: {formatPkr(data.inventoryOverview.inventoryRetailValuePaisa)}</span>}
                details={
                  <div>
                    Potential gross margin on hand:{' '}
                    <span className="tabular-nums font-semibold text-emerald-700">
                      {formatPkr(
                        Math.max(
                          0,
                          data.inventoryOverview.inventoryRetailValuePaisa -
                            data.inventoryOverview.inventoryCostValuePaisa
                        )
                      )}
                    </span>
                  </div>
                }
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
              <StockAlertList
                title="Out of stock"
                tone="red"
                items={data.inventoryOverview.outOfStockItems}
                emptyText="Nothing is out of stock."
                onViewItems={onViewItems ? () => onViewItems('out') : undefined}
              />
              <StockAlertList
                title="Low stock"
                tone="amber"
                items={data.inventoryOverview.lowStockItems}
                emptyText="Nothing is running low."
                onViewItems={onViewItems ? () => onViewItems('low') : undefined}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
