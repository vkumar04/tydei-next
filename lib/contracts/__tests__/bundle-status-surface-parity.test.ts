import { describe, it, expect } from "vitest"
import { synthesizeAlertsForFacility, type SynthBundle } from "@/lib/alerts/synthesizer"
import { deriveBundleShortfalls } from "@/lib/contracts/bundle-shortfalls"
import { evaluateBundle } from "@/lib/contracts/bundle-evaluate"
import { vendorTieInSelfPosition } from "@/lib/contracts/vendor-tie-in-position"

const MIN = 50_000
const WITHIN_HALF_CENT = MIN - 0.004
const SHORT_A_CENT = MIN - 0.01

function bundle(currentSpend: number): SynthBundle {
  return {
    bundleId: "b1",
    bundleLabel: "Arthrex bundle",
    primaryContractId: "c1",
    complianceMode: "all_or_nothing",
    members: [{ entityId: "c1", entityName: "Arthrex", currentSpend, minimumSpend: MIN }],
  }
}

function alertsFor(currentSpend: number) {
  return synthesizeAlertsForFacility({
    facilityId: "f1",
    now: new Date("2026-12-04T00:00:00Z"),
    cogRecords: [],
    contracts: [],
    rebates: [],
    paymentSchedules: [],
    bundles: [bundle(currentSpend)],
    existingAlerts: [],
  }).toCreate.filter((a) => a.alertType === "tie_in_at_risk")
}

function evaluated(currentSpend: number) {
  return evaluateBundle(
    "all_or_nothing",
    { baseRate: 2, bonusRate: null, acceleratorMultiplier: null, facilityBonusRate: null },
    [
      {
        memberId: "m1",
        contractId: "c1",
        vendorId: null,
        contractName: "Arthrex",
        vendorName: null,
        minimumSpend: MIN,
        weightPercent: 100,
        rebateContribution: null,
        currentSpend,
      },
    ],
  )
}

describe("tie-in bundle status agrees on every surface (meetsBundleMinimum)", () => {
  it.each([
    [WITHIN_HALF_CENT, true],
    [MIN, true],
    [SHORT_A_CENT, false],
  ])("spend %d against a $50,000 minimum: met = %s", (spend, met) => {
    const status = evaluated(spend)
    expect(status.members[0].compliant).toBe(met)
    expect(alertsFor(spend)).toHaveLength(met ? 0 : 1)
    expect(
      deriveBundleShortfalls({ bundleId: "b1", bundleLabel: "x", status }).hasShortfalls,
    ).toBe(!met)
    expect(
      vendorTieInSelfPosition({
        vendorId: "v",
        vendorName: "V",
        minimumSpend: MIN,
        rebateContribution: 1,
        currentSpend: spend,
      }).compliant,
    ).toBe(met)
  })
})
