import { describe, it, expect } from "vitest";
import {
  analyzeCOGSpendPatterns,
  type CogPurchase,
  type PricingFileRow,
} from "../cog-spend-analyzer";

function purchase(
  year: number,
  month: number,
  day: number,
  extendedPrice: number,
  extras: Partial<CogPurchase> = {},
): CogPurchase {
  return {
    transactionDate: new Date(Date.UTC(year, month - 1, day)),
    extendedPrice,
    vendorId: "V1",
    vendorItemNo: "ITEM-A",
    productDescription: "Item A",
    productCategory: "Gloves",
    ...extras,
  };
}

describe("analyzeCOGSpendPatterns", () => {
  it("empty purchases → all zeros, flags false", () => {
    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases: [],
      pricingFile: [],
    });

    expect(result.vendorId).toBe("V1");
    expect(result.totalSpend12Mo).toBe(0);
    expect(result.monthlyStdevPct).toBe(0);
    expect(result.seasonalityFlag).toBe(false);
    expect(result.top5ItemsBySpend).toEqual([]);
    expect(result.priceDriftVsPricingFile).toBeNull();
    expect(result.categoryMarketShare).toBe(0);
    expect(result.tieInRiskFlag).toBe(false);
  });

  it("steady monthly spend ($10K × 12 months) → stdev 0, flag false", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [];
    for (let offset = 11; offset >= 0; offset -= 1) {
      const d = new Date(Date.UTC(2026, 3, 15));
      d.setUTCMonth(d.getUTCMonth() - offset);
      purchases.push(
        purchase(d.getUTCFullYear(), d.getUTCMonth() + 1, 10, 10_000),
      );
    }

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      referenceDate,
    });

    expect(result.totalSpend12Mo).toBe(120_000);
    expect(result.monthlyStdevPct).toBe(0);
    expect(result.seasonalityFlag).toBe(false);
  });

  it("seasonal spend (9 months $0, 3 months $40K each) → stdev > 100%, flag true", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 1, 10, 40_000),
      purchase(2026, 2, 10, 40_000),
      purchase(2026, 3, 10, 40_000),
    ];

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      referenceDate,
    });

    expect(result.totalSpend12Mo).toBe(120_000);
    expect(result.monthlyStdevPct).toBeGreaterThan(100);
    expect(result.seasonalityFlag).toBe(true);
  });

  it("top 5 items correct order by spend", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 2, 1, 1_000, { vendorItemNo: "A", productDescription: "Alpha" }),
      purchase(2026, 2, 1, 5_000, { vendorItemNo: "B", productDescription: "Bravo" }),
      purchase(2026, 2, 2, 5_000, { vendorItemNo: "B", productDescription: "Bravo" }),
      purchase(2026, 2, 1, 2_000, { vendorItemNo: "C", productDescription: "Charlie" }),
      purchase(2026, 2, 1, 500, { vendorItemNo: "D", productDescription: "Delta" }),
      purchase(2026, 2, 1, 300, { vendorItemNo: "E", productDescription: "Echo" }),
      purchase(2026, 2, 1, 100, { vendorItemNo: "F", productDescription: "Foxtrot" }),
    ];

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      referenceDate,
    });

    expect(result.top5ItemsBySpend.map((i) => i.vendorItemNo)).toEqual([
      "B",
      "C",
      "A",
      "D",
      "E",
    ]);
    expect(result.top5ItemsBySpend[0]?.spend).toBe(10_000);
    expect(result.top5ItemsBySpend[0]?.description).toBe("Bravo");
  });

  it("price drift positive when purchases exceed contract prices", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 2, 1, 110, { vendorItemNo: "A" }),
      purchase(2026, 2, 1, 220, { vendorItemNo: "B" }),
    ];
    const pricingFile: PricingFileRow[] = [
      { vendorItemNo: "A", contractPrice: 100 },
      { vendorItemNo: "B", contractPrice: 200 },
    ];

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile,
      referenceDate,
    });

    expect(result.priceDriftVsPricingFile).toBeCloseTo(10, 6);
  });

  it("price drift is null when no pricing-file matches", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 2, 1, 110, { vendorItemNo: "A" }),
    ];
    const pricingFile: PricingFileRow[] = [
      { vendorItemNo: "ZZ", contractPrice: 50 },
    ];

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile,
      referenceDate,
    });

    expect(result.priceDriftVsPricingFile).toBeNull();
  });

  it("price drift averages price per unit, not per line, and matches normalized SKUs", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 2, 1, 330, { vendorItemNo: "abc-1", quantity: 3 }),
      purchase(2026, 2, 2, 110, { vendorItemNo: "ABC-1 ", quantity: 1 }),
    ];
    const pricingFile: PricingFileRow[] = [
      { vendorItemNo: "ABC-1", contractPrice: 100 },
    ];

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile,
      referenceDate,
    });

    expect(result.priceDriftVsPricingFile).toBeCloseTo(10, 6);
  });

  it("monthly mean is taken over the same 12 buckets as the stdev", () => {
    const referenceDate = new Date(Date.UTC(2026, 11, 11));
    const purchases: CogPurchase[] = [
      purchase(2025, 12, 20, 120_000),
    ];
    for (let m = 1; m <= 12; m += 1) {
      purchases.push(purchase(2026, m, 5, 10_000));
    }

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      referenceDate,
    });

    expect(result.totalSpend12Mo).toBe(240_000);
    expect(result.monthlyStdevPct).toBe(0);
    expect(result.seasonalityFlag).toBe(false);
  });

  it("category market share counts only categorized vendor spend and never exceeds 100%", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 2, 1, 300_000),
      purchase(2026, 2, 2, 700_000, { productCategory: null }),
    ];

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      categoryTotalSpend12Mo: 1_000_000,
      referenceDate,
    });
    expect(result.categoryMarketShare).toBeCloseTo(0.3, 6);
    expect(result.tieInRiskFlag).toBe(false);

    const explicit = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      categoryVendorSpend12Mo: 1_500_000,
      categoryTotalSpend12Mo: 1_000_000,
      referenceDate,
    });
    expect(explicit.categoryMarketShare).toBe(1);
  });

  it("tieInRiskFlag true when market share > 40%", () => {
    const referenceDate = new Date(Date.UTC(2026, 3, 15));
    const purchases: CogPurchase[] = [
      purchase(2026, 2, 1, 500_000),
    ];

    const over = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      categoryTotalSpend12Mo: 1_000_000,
      referenceDate,
    });
    expect(over.categoryMarketShare).toBeCloseTo(0.5, 6);
    expect(over.tieInRiskFlag).toBe(true);

    const under = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      categoryTotalSpend12Mo: 2_000_000,
      referenceDate,
    });
    expect(under.categoryMarketShare).toBeCloseTo(0.25, 6);
    expect(under.tieInRiskFlag).toBe(false);

    const exactly40 = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases,
      pricingFile: [],
      categoryTotalSpend12Mo: 1_250_000,
      referenceDate,
    });
    expect(exactly40.tieInRiskFlag).toBe(false);
  });

  it("custom referenceDate respected — older purchases excluded", () => {
    const oldPurchase = purchase(2023, 1, 1, 100_000);
    const referenceDate = new Date(Date.UTC(2026, 3, 15));

    const result = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases: [oldPurchase],
      pricingFile: [],
      referenceDate,
    });

    expect(result.totalSpend12Mo).toBe(0);
    expect(result.top5ItemsBySpend).toEqual([]);

    const nearReference = new Date(Date.UTC(2023, 5, 1));
    const includedResult = analyzeCOGSpendPatterns({
      vendorId: "V1",
      purchases: [oldPurchase],
      pricingFile: [],
      referenceDate: nearReference,
    });
    expect(includedResult.totalSpend12Mo).toBe(100_000);
  });
});
