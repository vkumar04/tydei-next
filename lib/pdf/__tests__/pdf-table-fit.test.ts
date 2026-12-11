import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUniqueOrThrow: vi.fn(async () => ({
        name: "Smith & Nephew Rebate Agreement",
        contractNumber: "C-1",
        contractType: "usage",
        status: "active",
        effectiveDate: new Date("2026-01-01"),
        expirationDate: new Date("2027-12-31"),
        totalValue: 10_888_027,
        annualValue: 3_000_000,
        autoRenewal: false,
        terminationNoticeDays: 90,
        vendor: { name: "SMITH & NEPHEW INC" },
        facility: { name: "Lighthouse Surgical Center" },
        terms: [],
        periods: [],
        rebates: [],
      })),
    },
    facility: { findUniqueOrThrow: vi.fn(async () => ({ name: "Lighthouse Surgical Center" })) },
    rebate: { findMany: vi.fn(async () => []) },
    surgeonUsage: { findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/pdf/surgeon-scorecard-data", () => ({
  loadSurgeonScorecardReportData: vi.fn(async () => ({
    totalCases: 1,
    totalSpend: 100,
    totalReimbursement: 200,
    avgCaseCost: 100,
    margin: { pricedCaseCount: 1, caseCount: 1, pricedMargin: 100, marginPct: 50 },
    surgeons: [],
  })),
}))

import { generateContractReport } from "@/lib/pdf/contract-report"
import { generateRebateReport } from "@/lib/pdf/rebate-report"
import { generateReportPerformancePDF } from "@/lib/pdf/report-performance"
import { generateSurgeonScorecard } from "@/lib/pdf/surgeon-scorecard"

const reports: [string, () => Promise<Uint8Array> | Uint8Array][] = [
  ["contract", () => generateContractReport("c-1")],
  ["rebate", () => generateRebateReport("f-1", { from: "2026-01-01", to: "2026-12-31" })],
  ["surgeon scorecard", () => generateSurgeonScorecard("f-1")],
  [
    "contract performance",
    () =>
      generateReportPerformancePDF({
        entityName: "Lighthouse Surgical Center",
        reportType: "usage",
        dateFrom: "2026-01-01",
        dateTo: "2026-12-31",
        contracts: [
          {
            id: "c-1",
            name: "Arthrex Preferred Supplier-Provider Rebate Agreement",
            contractNumber: "1000010442",
            vendor: "Arthrex",
            contractType: "usage",
            effectiveDate: "2024-01-01",
            expirationDate: "2027-12-31",
            totalValue: 19_015_020,
            rebateEarnedCanonical: 0,
            rebateCollectedCanonical: 0,
            marginCanonical: 0,
            periods: [
              {
                periodStart: "2026-01-01",
                periodEnd: "2026-01-31",
                totalSpend: 100,
                rebateEarned: 0,
                rebateCollected: 0,
                tierAchieved: null,
              },
            ],
          },
        ],
      }),
  ],
]

describe("PDF tables match their column widths", () => {
  afterEach(() => vi.restoreAllMocks())

  it.each(reports)("renders the %s report without a width warning", async (_name, render) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const bytes = await render()
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-")
    expect(log.mock.calls.flat().join("\n")).not.toContain("could not fit page")
  })
})
