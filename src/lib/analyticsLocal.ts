import type { AnalyticsData, BillWithItems, Category, Product } from '../shared/types.ts';

function roundQty(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function computeLocalAnalytics(
  bills: BillWithItems[],
  products: Product[],
  categories: Category[],
  startIso: string,
  endIso: string
): AnalyticsData {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const prodCatMap = new Map(products.map((p) => [p.id, p.category_id]));

  const inRange = bills.filter((b) => b.created_at >= startIso && b.created_at <= endIso);
  const completed = inRange.filter((b) => b.status === 'completed');
  const voidedCount = inRange.filter((b) => b.status === 'voided').length;

  let totalSalesPaisa = 0;
  let discountsPaisa = 0;
  let itemsSoldQty = 0;
  let cogsPaisa = 0;

  const dailyMap = new Map<string, { salesPaisa: number; bills: number; cogsPaisa: number }>();
  const productPerf = new Map<
    string,
    { productId: string; productName: string; unit: string; qtySold: number; revenuePaisa: number; costPaisa: number }
  >();
  const categoryPerf = new Map<string, { categoryId: string; categoryName: string; qtySold: number; revenuePaisa: number }>();

  for (const b of completed) {
    totalSalesPaisa += b.total_paisa;
    discountsPaisa += b.discount_paisa;
    const day = b.created_at.slice(0, 10);
    const dEntry = dailyMap.get(day) ?? { salesPaisa: 0, bills: 0, cogsPaisa: 0 };
    dEntry.salesPaisa += b.total_paisa;
    dEntry.bills += 1;

    for (const item of b.items) {
      itemsSoldQty = roundQty(itemsSoldQty + item.qty);
      cogsPaisa += item.line_cost_paisa;
      dEntry.cogsPaisa += item.line_cost_paisa;

      const pEntry = productPerf.get(item.product_id) ?? {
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
      productPerf.set(item.product_id, pEntry);

      const catId = prodCatMap.get(item.product_id) ?? 'uncategorized';
      const catName = catId && catMap.get(catId) ? catMap.get(catId)! : 'Uncategorized';
      const cEntry = categoryPerf.get(catId) ?? {
        categoryId: catId,
        categoryName: catName,
        qtySold: 0,
        revenuePaisa: 0,
      };
      cEntry.qtySold = roundQty(cEntry.qtySold + item.qty);
      cEntry.revenuePaisa += item.line_total_paisa;
      categoryPerf.set(catId, cEntry);
    }

    dailyMap.set(day, dEntry);
  }

  const grossProfitPaisa = totalSalesPaisa - cogsPaisa;
  const grossMarginPercent = totalSalesPaisa > 0 ? Math.round((grossProfitPaisa / totalSalesPaisa) * 1000) / 10 : 0;
  const sortedDays = Array.from(dailyMap.entries()).sort(([a], [b]) => a.localeCompare(b));

  let activeProducts = 0;
  let inactiveProducts = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let inventoryCostValuePaisa = 0;
  let inventoryRetailValuePaisa = 0;

  for (const p of products) {
    if (p.is_active) {
      activeProducts += 1;
      if (p.current_qty <= 0) outOfStockCount += 1;
      else if (p.current_qty <= p.low_stock_threshold) lowStockCount += 1;
      if (p.current_qty > 0) {
        inventoryCostValuePaisa += Math.round(p.current_qty * p.purchase_cost_paisa);
        inventoryRetailValuePaisa += Math.round(p.current_qty * p.selling_price_paisa);
      }
    } else {
      inactiveProducts += 1;
    }
  }

  return {
    range: { start: startIso, end: endIso },
    salesOverview: {
      totalSalesPaisa,
      billCount: completed.length,
      voidedCount,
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
      bestSelling: Array.from(productPerf.values())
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
      topCategories: Array.from(categoryPerf.values())
        .sort((a, b) => b.revenuePaisa - a.revenuePaisa)
        .slice(0, 10),
    },
    inventoryOverview: {
      activeProducts,
      inactiveProducts,
      lowStockCount,
      outOfStockCount,
      inventoryCostValuePaisa,
      inventoryRetailValuePaisa,
    },
  };
}
