import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import {
  buildAuditSampleNotice,
  buildScanCeilingNotice,
  buildComplianceRateSubtitle,
  buildViolationScopeLabel,
  needsReviewLabel,
} from "@/components/facility/reports/compliance-report-client"

describe("buildAuditSampleNotice", () => {
  it("names both numbers and the cap when the table is a sample", () => {
    const notice = buildAuditSampleNotice({
      shown: 500,
      totalPurchases: 3760,
      sampleLimit: 500,
      sampleTruncated: true,
      scanTruncated: false,
    })
    expect(notice).toContain("500 most recent of 3,760 purchases")
    expect(notice).toContain("capped at 500 rows")
  })

  it("says the headline counts are NOT capped with the table", () => {
    const notice = buildAuditSampleNotice({
      shown: 500,
      totalPurchases: 3760,
      sampleLimit: 500,
      sampleTruncated: true,
      scanTruncated: false,
    })
    expect(notice).toContain("computed over all 3,760")
  })

  it("says the sample is recency-ordered, not representative", () => {
    const notice = buildAuditSampleNotice({
      shown: 500,
      totalPurchases: 3760,
      sampleLimit: 500,
      sampleTruncated: true,
      scanTruncated: false,
    })
    expect(notice).toContain("ordered newest-first")
    expect(notice).toContain("oldest purchases in the range are the ones missing")
  })

  it("fires on a client-side cap even when the server reports no truncation", () => {
    const notice = buildAuditSampleNotice({
      shown: 200,
      totalPurchases: 409,
      sampleLimit: 500,
      sampleTruncated: false,
      scanTruncated: false,
    })
    expect(notice).not.toBeNull()
    expect(notice).toContain("200 most recent of 409 purchases")
  })

  it("never quotes a cap larger than the rows actually on screen", () => {
    const notice = buildAuditSampleNotice({
      shown: 200,
      totalPurchases: 409,
      sampleLimit: 500,
      sampleTruncated: false,
      scanTruncated: false,
    })
    expect(notice).toContain("capped at 200 rows")
    expect(notice).not.toContain("capped at 500 rows")
  })

  it("stays silent when the table already shows every purchase", () => {
    expect(
      buildAuditSampleNotice({
        shown: 113,
        totalPurchases: 113,
        sampleLimit: 500,
        sampleTruncated: false,
        scanTruncated: false,
      }),
    ).toBeNull()
    expect(
      buildAuditSampleNotice({
        shown: 0,
        totalPurchases: 0,
        sampleLimit: 500,
        sampleTruncated: false,
        scanTruncated: false,
      }),
    ).toBeNull()
  })

  it("falls back to the rendered count when the cap arrives unusable", () => {
    for (const sampleLimit of [undefined, null, Number.NaN]) {
      const notice = buildAuditSampleNotice({
        shown: 500,
        totalPurchases: 3760,
        sampleLimit,
        sampleTruncated: true,
        scanTruncated: false,
      })
      expect(notice).toContain("capped at 500 rows")
      expect(notice).not.toContain("NaN")
    }
  })

  it("stops calling the total a window total when the scan was partial", () => {
    const notice = buildAuditSampleNotice({
      shown: 500,
      totalPurchases: 200000,
      sampleLimit: 500,
      sampleTruncated: true,
      scanTruncated: true,
    })
    expect(notice).toContain("200,000 purchases scanned")
    expect(notice).not.toContain("in this window —")
    expect(notice).toContain("only part of this window")
    expect(notice).toContain("oldest purchases scanned are the ones missing")
  })
})

describe("the Audit Detail table renders the whole returned sample", () => {
  const SOURCE = readFileSync(
    join(import.meta.dirname, "..", "compliance-report-client.tsx"),
    "utf8",
  )
  const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(
    /^\s*\/\/.*$/gm,
    "",
  )

  it("never re-slices, splices or filters `audits` before rendering", () => {
    expect(CODE).not.toMatch(/audits\s*\.\s*(slice|splice|filter)\s*\(/)
  })

  it("passes the rendered row count to the notice, not a constant", () => {
    expect(CODE).toContain("shown: data.audits.length")
  })

  it("keys the empty state off the window total, not the sample", () => {
    expect(CODE).toContain("data.totalPurchases === 0")
    expect(CODE).not.toMatch(/data\.audits\.length === 0\s*\?/)
  })
})

describe("buildScanCeilingNotice", () => {
  it("stays silent in the expected case", () => {
    expect(
      buildScanCeilingNotice({ scanTruncated: false, scanned: 1138 }),
    ).toBeNull()
  })

  it("says the MATH is partial, not just the table", () => {
    const notice = buildScanCeilingNotice({
      scanTruncated: true,
      scanned: 200000,
    })
    expect(notice).toContain("200,000 most recent purchases scanned")
    expect(notice).toContain("compliance rate included")
    expect(notice).toContain("not the whole window")
  })
})

describe("buildComplianceRateSubtitle", () => {
  it("names the window as the denominator's scope", () => {
    expect(
      buildComplianceRateSubtitle({
        compliantPurchases: 1024,
        totalPurchases: 3760,
        scanTruncated: false,
      }),
    ).toBe("1,024 of 3,760 purchases in this window")
  })

  it("stops calling the denominator a window total when the scan is partial", () => {
    const subtitle = buildComplianceRateSubtitle({
      compliantPurchases: 180000,
      totalPurchases: 200000,
      scanTruncated: true,
    })
    expect(subtitle).toContain("partial")
    expect(subtitle).not.toContain("in this window")
  })
})

describe("buildViolationScopeLabel", () => {
  it("says the counters cover every purchase, not the audit sample", () => {
    expect(buildViolationScopeLabel(false)).toBe(
      "violations · all purchases in this window",
    )
  })

  it("downgrades the claim when the scan was partial", () => {
    expect(buildViolationScopeLabel(true)).toBe(
      "violations · purchases scanned (partial)",
    )
  })
})

describe("needsReviewLabel", () => {
  it("names the UOM rows that need review and is absent when there are none", () => {
    expect(needsReviewLabel({ UOM_REVIEW: 72, PRICE_VARIANCE: 3 })).toBe(
      "72 need review (unit of measure differs); counted as not compliant",
    )
    expect(needsReviewLabel({ PRICE_VARIANCE: 3 })).toBeNull()
  })
})
