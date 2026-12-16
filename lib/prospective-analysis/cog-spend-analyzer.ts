import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window";
import { normalizeSku } from "@/lib/contracts/normalize-sku";
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical";

export interface CogPurchase {
  transactionDate: Date;
  extendedPrice: number;
  quantity?: number | null;
  vendorId: string;
  vendorItemNo?: string | null;
  productDescription?: string | null;
  productCategory?: string | null;
}

export interface PricingFileRow {
  vendorItemNo: string;
  contractPrice: number;
}

export interface SpendPatternAnalysis {
  vendorId: string;
  totalSpend12Mo: number;
  monthlyStdevPct: number;
  seasonalityFlag: boolean;
  top5ItemsBySpend: Array<{
    vendorItemNo: string;
    description: string;
    spend: number;
  }>;
  priceDriftVsPricingFile: number | null;
  categoryMarketShare: number;
  tieInRiskFlag: boolean;
}

export interface AnalyzeCOGSpendPatternsInput {
  vendorId: string;
  purchases: CogPurchase[];
  pricingFile: PricingFileRow[];
  categoryVendorSpend12Mo?: number;
  categoryTotalSpend12Mo?: number;
  referenceDate?: Date;
}

const SEASONALITY_PCT_THRESHOLD = 20;
const TIE_IN_SHARE_THRESHOLD = 0.4;
const TOP_ITEM_COUNT = 5;

function twelveMonthsBefore(reference: Date): Date {
  return getTrailing12MonthWindow(reference).start;
}

function monthKey(d: Date): string {
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  return `${year}-${month.toString().padStart(2, "0")}`;
}

function buildMonthWindow(reference: Date): string[] {
  const keys: string[] = [];
  const anchor = new Date(
    Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth(), 1),
  );
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(anchor.getTime());
    d.setUTCMonth(d.getUTCMonth() - i);
    keys.push(monthKey(d));
  }
  return keys;
}

export function analyzeCOGSpendPatterns(
  input: AnalyzeCOGSpendPatternsInput,
): SpendPatternAnalysis {
  const {
    vendorId,
    purchases,
    pricingFile,
    categoryTotalSpend12Mo = 0,
  } = input;

  let referenceDate: Date;
  if (input.referenceDate) {
    referenceDate = input.referenceDate;
  } else if (purchases.length > 0) {
    const maxMs = purchases.reduce(
      (acc, p) => Math.max(acc, p.transactionDate.getTime()),
      Number.NEGATIVE_INFINITY,
    );
    referenceDate = new Date(maxMs);
  } else {
    referenceDate = new Date();
  }

  const windowStart = twelveMonthsBefore(referenceDate);
  const inWindow = purchases.filter(
    (p) =>
      p.transactionDate.getTime() > windowStart.getTime() &&
      p.transactionDate.getTime() <= referenceDate.getTime(),
  );

  const totalSpend12Mo = inWindow.reduce((acc, p) => acc + p.extendedPrice, 0);

  const monthKeys = buildMonthWindow(referenceDate);
  const monthlyTotals = new Map<string, number>(monthKeys.map((k) => [k, 0]));
  for (const p of inWindow) {
    const key = monthKey(p.transactionDate);
    if (monthlyTotals.has(key)) {
      monthlyTotals.set(key, (monthlyTotals.get(key) ?? 0) + p.extendedPrice);
    }
  }
  const monthly = monthKeys.map((k) => monthlyTotals.get(k) ?? 0);
  const monthlyMean = monthly.reduce((acc, m) => acc + m, 0) / 12;
  const variance =
    monthly.reduce((acc, m) => acc + (m - monthlyMean) ** 2, 0) / 12;
  const monthlyStdev = Math.sqrt(variance);
  const monthlyStdevPct =
    monthlyMean > 0 ? (monthlyStdev / monthlyMean) * 100 : 0;
  const seasonalityFlag = monthlyStdevPct > SEASONALITY_PCT_THRESHOLD;

  type ItemAgg = { spend: number; description: string; count: number };
  const itemAgg = new Map<string, ItemAgg>();
  for (const p of inWindow) {
    const key = p.vendorItemNo ?? "";
    if (!key) continue;
    const existing = itemAgg.get(key);
    if (existing) {
      existing.spend += p.extendedPrice;
      existing.count += 1;
      if (!existing.description && p.productDescription) {
        existing.description = p.productDescription;
      }
    } else {
      itemAgg.set(key, {
        spend: p.extendedPrice,
        description: p.productDescription ?? key,
        count: 1,
      });
    }
  }
  const top5ItemsBySpend = Array.from(itemAgg.entries())
    .map(([vendorItemNo, agg]) => ({
      vendorItemNo,
      description: agg.description || vendorItemNo,
      spend: agg.spend,
    }))
    .sort((a, b) => b.spend - a.spend)
    .slice(0, TOP_ITEM_COUNT);

  const unitAgg = new Map<string, { spend: number; units: number }>();
  for (const p of inWindow) {
    const key = normalizeSku(p.vendorItemNo);
    if (!key) continue;
    const units = p.quantity && p.quantity > 0 ? p.quantity : 1;
    const existing = unitAgg.get(key) ?? { spend: 0, units: 0 };
    existing.spend += p.extendedPrice;
    existing.units += units;
    unitAgg.set(key, existing);
  }

  let driftSum = 0;
  let driftMatches = 0;
  const seenPricingSkus = new Set<string>();
  for (const row of pricingFile) {
    const sku = normalizeSku(row.vendorItemNo);
    if (!sku || seenPricingSkus.has(sku)) continue;
    const agg = unitAgg.get(sku);
    if (!agg || agg.units <= 0 || row.contractPrice <= 0) continue;
    seenPricingSkus.add(sku);
    const avgPurchasePrice = agg.spend / agg.units;
    const drift =
      ((avgPurchasePrice - row.contractPrice) / row.contractPrice) * 100;
    driftSum += drift;
    driftMatches += 1;
  }
  const priceDriftVsPricingFile =
    driftMatches > 0 ? driftSum / driftMatches : null;

  const categoryVendorSpend12Mo =
    input.categoryVendorSpend12Mo ??
    inWindow
      .filter((p) => canonicalizeCategoryName(p.productCategory) !== "")
      .reduce((acc, p) => acc + p.extendedPrice, 0);
  const categoryMarketShare =
    categoryTotalSpend12Mo > 0
      ? Math.min(1, Math.max(0, categoryVendorSpend12Mo / categoryTotalSpend12Mo))
      : 0;
  const tieInRiskFlag = categoryMarketShare > TIE_IN_SHARE_THRESHOLD;

  return {
    vendorId,
    totalSpend12Mo,
    monthlyStdevPct,
    seasonalityFlag,
    top5ItemsBySpend,
    priceDriftVsPricingFile,
    categoryMarketShare,
    tieInRiskFlag,
  };
}
