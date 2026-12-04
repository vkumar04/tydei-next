import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { headlineProjection } from "@/lib/contracts/headline-projection"

const AS_OF = new Date("2026-12-01T12:00:00Z")
const ROOT = join(__dirname, "..", "..", "..")
const DETAIL = readFileSync(join(ROOT, "components/contracts/contract-detail-client.tsx"), "utf8")
const TERMS = readFileSync(join(ROOT, "components/contracts/contract-terms-display.tsx"), "utf8")
const OVERVIEW = readFileSync(join(ROOT, "components/contracts/tabs/overview-tab.tsx"), "utf8")
const PERFORMANCE = readFileSync(join(ROOT, "components/contracts/contract-performance-card.tsx"), "utf8")

describe("headlineProjection", () => {
  it("hides the projection on an expired contract", () => {
    expect(
      headlineProjection({ status: "expired", expirationDate: "2026-10-13" }, 57770, AS_OF),
    ).toBeNull()
    expect(
      headlineProjection({ status: "active", expirationDate: "2026-10-13" }, 57770, AS_OF),
    ).toBeNull()
  })

  it("hides it when there is no open-period projection", () => {
    expect(headlineProjection({ status: "active", expirationDate: "2027-06-07" }, 0, AS_OF)).toBeNull()
    expect(headlineProjection({ status: "active", expirationDate: "2027-06-07" }, null, AS_OF)).toBeNull()
  })

  it("shows the timeline's open-period projection on an in-force contract", () => {
    expect(
      headlineProjection({ status: "active", expirationDate: "2027-12-31" }, "97155.4", AS_OF),
    ).toBeCloseTo(97155.4, 2)
  })
})

describe("the header projects the rebate at the current run rate", () => {
  it("projects from the header's rolling-12 spend through projectedRunRateRebate", () => {
    expect(DETAIL).toContain("projectedRunRateRebate(contract.terms, totalSpend)")
    expect(DETAIL).not.toContain("headlineProjection")
    expect(DETAIL).not.toContain("queryKeys.contracts.accrualTimeline(contractId)")
    expect(DETAIL).toContain("projected at period end if current pace holds")
  })

  it("the tier card scales the next-tier projection to the paid share and hides it on expired contracts", () => {
    expect(TERMS).toContain("progress.projectedAdditionalRebate * Math.min(1, Math.max(0, paidShare))")
    expect(DETAIL).toContain("showProjections={isContractInForce(contract, mountTime)}")
  })
})

describe("the overview utilization card uses the tier card's in-force gate", () => {
  it("passes isContractInForce to the overview tab and hides utilization when it is false", () => {
    expect(DETAIL.match(/showProjections=\{isContractInForce\(contract, mountTime\)\}/g)).toHaveLength(2)
    expect(OVERVIEW).toContain("showProjections={showProjections}")
    expect(PERFORMANCE).toContain("const util = showProjections ? data.utilization : null")
  })
})
