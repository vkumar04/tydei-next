
import { describe, it, expect } from "vitest"
import {
  synthesizeAlertsForFacility,
  OFF_CONTRACT_DOLLAR_THRESHOLD,
  TIER_THRESHOLD_PERCENT,
  REBATE_DUE_MIN_OUTSTANDING,
  type SynthInput,
  type SynthCogRecord,
  type SynthContract,
  type SynthRebate,
  type SynthPaymentSchedule,
  type SynthExistingAlert,
} from "../synthesizer"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"

const FACILITY = "fac-1"
const NOW = new Date("2026-04-18T00:00:00.000Z")

function baseInput(partial: Partial<SynthInput> = {}): SynthInput {
  return {
    facilityId: FACILITY,
    now: NOW,
    cogRecords: [],
    contracts: [],
    rebates: [],
    paymentSchedules: [],
    existingAlerts: [],
    ...partial,
  }
}

describe("synthesizer: off_contract", () => {
  const offRow = (overrides: Partial<SynthCogRecord> = {}): SynthCogRecord => ({
    id: "r-1",
    poNumber: "PO-100",
    vendorId: "vend-1",
    vendorName: "Acme",
    inventoryNumber: "SKU-1",
    inventoryDescription: "Widget",
    unitCost: 600,
    quantity: 1,
    extendedPrice: 600,
    contractPrice: null,
    matchStatus: "off_contract_item",
    transactionDate: new Date("2026-04-10"),
    ...overrides,
  })

  it("creates an alert when vendor exceeds the dollar threshold", () => {
    const input = baseInput({
      cogRecords: [offRow({ id: "r-1", extendedPrice: OFF_CONTRACT_DOLLAR_THRESHOLD + 500 })],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("off_contract")
    expect(toCreate[0].vendorId).toBe("vend-1")
    expect(toResolve).toEqual([])
  })

  it("rolls up multiple POs into ONE vendor-level alert (2026-06-21 refactor)", () => {
    const input = baseInput({
      cogRecords: [
        offRow({ id: "a", poNumber: "PO-100", extendedPrice: 2000 }),
        offRow({ id: "b", poNumber: "PO-200", extendedPrice: 2000 }),
      ],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    const meta = toCreate[0].metadata as {
      po_id: string
      item_count: number
      total_amount: number
      dedupeKey: string
    }
    expect(meta.po_id).toBe("")
    expect(meta.item_count).toBe(2)
    expect(meta.total_amount).toBe(4000)
    expect(meta.dedupeKey).toBe("off_contract:vend-1:rollup")
  })

  it("skips vendors below both thresholds", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 100 })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("does not create a second alert when a vendor rollup alert already exists", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 5000 })],
      existingAlerts: [
        {
          id: "existing-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:rollup" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve, toUpdate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual([])
    expect(toUpdate.map((u) => u.id)).toEqual(["existing-1"])
  })

  it("updates an open rollup alert whose amount changed, keeping its id", () => {
    const first = synthesizeAlertsForFacility(
      baseInput({ cogRecords: [offRow({ extendedPrice: 13534960 })] }),
    )
    const stale = first.toCreate[0]!
    const second = synthesizeAlertsForFacility(
      baseInput({
        cogRecords: [offRow({ extendedPrice: 3550487.65 })],
        existingAlerts: [
          {
            id: "open-1",
            alertType: stale.alertType,
            contractId: null,
            vendorId: "vend-1",
            metadata: stale.metadata,
            status: "read",
            title: stale.title,
            description: stale.description,
            severity: stale.severity,
          },
        ],
      }),
    )
    expect(second.toCreate).toEqual([])
    expect(second.toResolve).toEqual([])
    expect(second.toUpdate).toHaveLength(1)
    expect(second.toUpdate[0]!.id).toBe("open-1")
    expect(second.toUpdate[0]!.title).toBe(
      "$3,550,488 off-contract spend from Acme in the last 12 months",
    )
    expect(
      (second.toUpdate[0]!.metadata as { total_amount: number }).total_amount,
    ).toBe(3550487.65)
  })

  it("never updates a dismissed alert", () => {
    const { toUpdate, toCreate } = synthesizeAlertsForFacility(
      baseInput({
        cogRecords: [offRow({ extendedPrice: 9000 })],
        existingAlerts: [
          {
            id: "dismissed-2",
            alertType: "off_contract",
            contractId: null,
            vendorId: "vend-1",
            metadata: { dedupeKey: "off_contract:vend-1:rollup", total_amount: 1 },
            status: "dismissed",
          },
        ],
      }),
    )
    expect(toUpdate).toEqual([])
    expect(toCreate).toEqual([])
  })

  it("only counts off-contract rows from the trailing 12 months", () => {
    const { toCreate } = synthesizeAlertsForFacility(
      baseInput({
        cogRecords: [
          offRow({ id: "old", extendedPrice: 900000, transactionDate: new Date("2025-03-01") }),
          offRow({ id: "future", extendedPrice: 800000, transactionDate: new Date("2026-06-01") }),
          offRow({ id: "recent", extendedPrice: 5000, transactionDate: new Date("2025-06-01") }),
        ],
      }),
    )
    expect(toCreate).toHaveLength(1)
    const meta = toCreate[0]!.metadata as { total_amount: number; item_count: number }
    expect(meta.total_amount).toBe(5000)
    expect(meta.item_count).toBe(1)
  })

  it("auto-resolves a legacy per-PO alert, replacing it with the vendor rollup", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 5000 })],
      existingAlerts: [
        {
          id: "legacy-po",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:PO-100" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual(["legacy-po"])
    expect(toCreate).toHaveLength(1)
    expect((toCreate[0].metadata as { dedupeKey: string }).dedupeKey).toBe(
      "off_contract:vend-1:rollup",
    )
  })

  it("does NOT re-create a dismissed off_contract condition (dismiss sticks)", () => {
    const input = baseInput({
      cogRecords: [offRow({ extendedPrice: 5000 })],
      existingAlerts: [
        {
          id: "dismissed-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:rollup" },
          status: "dismissed",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual([])
  })

  it("resolves an existing off_contract alert when the PO no longer appears", () => {
    const input = baseInput({
      cogRecords: [],
      existingAlerts: [
        {
          id: "stale-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "vend-1",
          metadata: { dedupeKey: "off_contract:vend-1:PO-100" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual(["stale-1"])
  })
})

describe("synthesizer: expiring_contract", () => {
  const contract = (overrides: Partial<SynthContract> = {}): SynthContract => ({
    id: "c-1",
    name: "Acme Supply",
    status: "active",
    expirationDate: new Date("2026-06-01"),
    annualValue: 100000,
    vendorId: "vend-1",
    vendorName: "Acme",
    currentSpend: 0,
    tiers: [],
    ...overrides,
  })

  it("creates when within 90 days of expiration", () => {
    const input = baseInput({ contracts: [contract()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("expiring_contract")
    expect((toCreate[0].metadata as { days_until_expiry: number }).days_until_expiry).toBeLessThanOrEqual(90)
  })

  it("uses 'high' severity when within 30 days", () => {
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2026-05-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate[0].severity).toBe("high")
  })

  it("skips when >90 days out", () => {
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2027-01-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips already-expired contracts", () => {
    const input = baseInput({
      contracts: [contract({ expirationDate: new Date("2026-01-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("still alerts when the stored status already says expiring", () => {
    const input = baseInput({ contracts: [contract({ status: "expiring" })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("expiring_contract")
  })

  it("skips inactive contracts", () => {
    const input = baseInput({
      contracts: [contract({ status: "draft" })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("uses the fixed 90-day expiring window: day 90 alerts, day 91 does not", () => {
    const day = 24 * 60 * 60 * 1000
    const at = (n: number) => new Date(NOW.getTime() + n * day)
    const { toCreate } = synthesizeAlertsForFacility(
      baseInput({
        contracts: [
          contract({ id: "c-90", expirationDate: at(90) }),
          contract({ id: "c-91", expirationDate: at(91) }),
          contract({ id: "c-180", expirationDate: at(180) }),
        ],
      }),
    )
    expect(toCreate.map((a) => a.contractId)).toEqual(["c-90"])
    expect(toCreate[0].severity).toBe("low")
  })

  it("rates severity on the shared 14 / 30 day ladder", () => {
    const day = 24 * 60 * 60 * 1000
    const at = (n: number) => new Date(NOW.getTime() + n * day)
    const { toCreate } = synthesizeAlertsForFacility(
      baseInput({
        contracts: [
          contract({ id: "c-14", expirationDate: at(14) }),
          contract({ id: "c-15", expirationDate: at(15) }),
          contract({ id: "c-30", expirationDate: at(30) }),
          contract({ id: "c-31", expirationDate: at(31) }),
        ],
      }),
    )
    expect(Object.fromEntries(toCreate.map((a) => [a.contractId, a.severity]))).toEqual({
      "c-14": "high",
      "c-15": "medium",
      "c-30": "medium",
      "c-31": "low",
    })
  })

  it("resolves an open alert for a contract now outside the 90-day window", () => {
    const day = 24 * 60 * 60 * 1000
    const { toResolve } = synthesizeAlertsForFacility(
      baseInput({
        contracts: [contract({ expirationDate: new Date(NOW.getTime() + 150 * day) })],
        existingAlerts: [
          {
            id: "exp-150",
            alertType: "expiring_contract",
            contractId: "c-1",
            vendorId: "vend-1",
            metadata: { dedupeKey: "expiring_contract:c-1" },
            status: "new_alert",
          },
        ],
      }),
    )
    expect(toResolve).toContain("exp-150")
  })

  it("resolves when the contract is no longer expiring soon", () => {
    const input = baseInput({
      contracts: [],
      existingAlerts: [
        {
          id: "exp-1",
          alertType: "expiring_contract",
          contractId: "c-1",
          vendorId: "vend-1",
          metadata: { dedupeKey: "expiring_contract:c-1" },
          status: "new_alert",
        },
      ],
    })
    const { toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual(["exp-1"])
  })
})

describe("synthesizer: tier_threshold", () => {
  const c = (overrides: Partial<SynthContract> = {}): SynthContract => ({
    id: "c-2",
    name: "Bulk Supply",
    status: "active",
    expirationDate: new Date("2027-01-01"),
    annualValue: 500000,
    vendorId: "vend-2",
    vendorName: "Bulk",
    currentSpend: 85000,
    tiers: [
      { tierNumber: 1, spendMin: 50000, spendMax: 99999, rebateValue: 0.02 },
      { tierNumber: 2, spendMin: 100000, spendMax: null, rebateValue: 0.03 },
    ],
    ...overrides,
  })

  it("creates when within the configured percent of the next tier", () => {
    const input = baseInput({ contracts: [c()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("tier_threshold")
    const meta = toCreate[0].metadata as { target_tier: number; amount_needed: number }
    expect(meta.target_tier).toBe(2)
    expect(meta.amount_needed).toBe(15000)
  })

  it("skips when the gap exceeds the threshold percent", () => {
    const input = baseInput({ contracts: [c({ currentSpend: 50000 })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(TIER_THRESHOLD_PERCENT).toBeLessThan(0.5)
    expect(toCreate).toEqual([])
  })

  it("skips when already past the top tier", () => {
    const input = baseInput({
      contracts: [c({ currentSpend: 200000 })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("does not pitch a next tier that adds no payable rebate, and resolves the open alert for it", () => {
    const existing: SynthExistingAlert = {
      id: "tier-zero-step",
      alertType: "tier_threshold",
      contractId: "c-2",
      vendorId: "vend-2",
      metadata: { dedupeKey: "tier_threshold:c-2:2" },
      status: "new_alert",
    }
    const zeroStep = synthesizeAlertsForFacility(
      baseInput({ contracts: [c({ nextStepPayable: false })], existingAlerts: [existing] }),
    )
    expect(zeroStep.toCreate).toEqual([])
    expect(zeroStep.toResolve).toEqual(["tier-zero-step"])

    const payable = synthesizeAlertsForFacility(
      baseInput({ contracts: [c({ nextStepPayable: true })], existingAlerts: [existing] }),
    )
    expect(payable.toResolve).toEqual([])
    expect(payable.toCreate).toEqual([])
  })

  it("resolves an existing tier alert when spend now exceeds the tier", () => {
    const input = baseInput({
      contracts: [c({ currentSpend: 110000 })],
      existingAlerts: [
        {
          id: "tier-1",
          alertType: "tier_threshold",
          contractId: "c-2",
          vendorId: "vend-2",
          metadata: { dedupeKey: "tier_threshold:c-2:2" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toResolve).toEqual(["tier-1"])
  })

  it("records the open period's end on the alert", () => {
    const input = baseInput({ contracts: [c({ tierPeriodEnd: new Date("2026-06-30T23:59:59.999Z") })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect((toCreate[0].metadata as { period_end?: string }).period_end).toBe("2026-06-30T23:59:59.999Z")
  })

  describe("when the contract's tier basis could not be loaded", () => {
    const failed = (id: string, periodEnd?: string): SynthExistingAlert => ({
      id,
      alertType: "tier_threshold",
      contractId: "c-2",
      vendorId: "vend-2",
      metadata: {
        dedupeKey: "tier_threshold:c-2:2",
        ...(periodEnd ? { period_end: periodEnd } : {}),
      },
      status: "new_alert",
    })
    const run = (alert: SynthExistingAlert) =>
      synthesizeAlertsForFacility(
        baseInput({
          contracts: [c({ currentSpend: 0, tiers: [] })],
          existingAlerts: [alert],
          tierBasisUnavailableContractIds: new Set(["c-2"]),
        }),
      )

    it("keeps the open alert while its period is still running", () => {
      expect(run(failed("tier-open", "2026-06-30T23:59:59.999Z")).toResolve).toEqual([])
    })

    it("resolves the open alert once its period has ended", () => {
      expect(run(failed("tier-stale", "2026-03-31T23:59:59.999Z")).toResolve).toEqual(["tier-stale"])
    })

    it("keeps an alert that predates the recorded period end", () => {
      expect(run(failed("tier-legacy")).toResolve).toEqual([])
    })
  })
})

describe("synthesizer: rebate_due", () => {
  const rebate = (overrides: Partial<SynthRebate> = {}): SynthRebate => ({
    id: "p-1",
    contractId: "c-3",
    contractName: "Acme Q1",
    vendorId: "vend-3",
    vendorName: "Acme",
    payPeriodStart: new Date("2026-01-01"),
    payPeriodEnd: new Date("2026-03-31"),
    rebateEarned: 5000,
    rebateCollected: 0,
    collectionDate: null,
    ...overrides,
  })

  it("creates when a closed period has an uncollected earned rebate", () => {
    const input = baseInput({ rebates: [rebate()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("rebate_due")
    expect((toCreate[0].metadata as { amount: number }).amount).toBe(5000)
  })

  it("surfaces periods closed long ago, rolled up per contract", () => {
    const input = baseInput({
      rebates: [
        rebate({ id: "r-a", payPeriodStart: new Date("2023-01-01"), payPeriodEnd: new Date("2023-06-30"), rebateEarned: 300_000 }),
        rebate({ id: "r-b", payPeriodStart: new Date("2023-07-01"), payPeriodEnd: new Date("2023-12-31"), rebateEarned: 235_078 }),
        rebate({ id: "r-c", payPeriodStart: new Date("2024-01-01"), payPeriodEnd: new Date("2024-12-31"), rebateEarned: 1_000_000 }),
      ],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect((toCreate[0].metadata as { amount: number }).amount).toBe(1_535_078)
    expect(toCreate[0].description).toContain("across 3 periods")
  })

  it("counts rebateCollected without a collectionDate as uncollected, like the canonical collected reducer", () => {
    const input = baseInput({ rebates: [rebate({ rebateCollected: 1200 })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect((toCreate[0].metadata as { amount: number }).amount).toBe(5000)
  })

  it("skips rows that carry a collectionDate", () => {
    const input = baseInput({
      rebates: [rebate({ rebateCollected: 5000, collectionDate: new Date("2026-04-10") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips when the period has not ended yet", () => {
    const input = baseInput({
      rebates: [rebate({ payPeriodEnd: new Date("2026-12-31") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips zero-earned rows", () => {
    const input = baseInput({ rebates: [rebate({ rebateEarned: 0 })] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("nets a partially collected row into the contract's outstanding, matching the header", () => {
    const input = baseInput({
      rebates: [
        rebate({ id: "r-open", rebateEarned: 5000 }),
        rebate({
          id: "r-part",
          payPeriodStart: new Date("2025-10-01"),
          payPeriodEnd: new Date("2025-12-31"),
          rebateEarned: 4000,
          rebateCollected: 2500,
          collectionDate: new Date("2026-02-01"),
        }),
      ],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    const meta = toCreate[0].metadata as { amount: number; period: string }
    expect(meta.amount).toBe(6500)
    expect(meta.amount).toBe(sumOutstandingRebates(input.rebates, NOW))
    expect(meta.period).toBe("2 periods")
  })

  it("subtracts an over-collected period, and clears when the contract is net overpaid", () => {
    const over = rebate({
      id: "r-over",
      payPeriodStart: new Date("2025-10-01"),
      payPeriodEnd: new Date("2025-12-31"),
      rebateEarned: 1000,
      rebateCollected: 3000,
      collectionDate: new Date("2026-02-01"),
    })
    const partial = synthesizeAlertsForFacility(baseInput({ rebates: [rebate(), over] }))
    expect((partial.toCreate[0].metadata as { amount: number }).amount).toBe(3000)
    const overpaid = synthesizeAlertsForFacility(
      baseInput({ rebates: [rebate({ rebateEarned: 1500 }), over] }),
    )
    expect(overpaid.toCreate).toEqual([])
  })

  it("raises nothing below the materiality floor: float dust after a full collection", () => {
    expect(REBATE_DUE_MIN_OUTSTANDING).toBe(1)
    const dust = rebate({
      rebateEarned: 287_408.09,
      rebateCollected: 287_408.0,
      collectionDate: new Date("2026-04-10"),
    })
    expect(sumOutstandingRebates([dust], NOW)).toBeGreaterThan(0)
    expect(sumOutstandingRebates([dust], NOW)).toBeLessThan(REBATE_DUE_MIN_OUTSTANDING)
    expect(synthesizeAlertsForFacility(baseInput({ rebates: [dust] })).toCreate).toEqual([])
    expect(
      synthesizeAlertsForFacility(baseInput({ rebates: [rebate({ rebateEarned: 0.99 })] })).toCreate,
    ).toEqual([])
  })

  it("raises at exactly the floor", () => {
    const { toCreate } = synthesizeAlertsForFacility(
      baseInput({ rebates: [rebate({ rebateEarned: REBATE_DUE_MIN_OUTSTANDING })] }),
    )
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].description).toBe("$1.00 in earned rebates pending collection from Acme.")
  })

  it("auto-resolves an open alert whose outstanding fell below the floor", () => {
    const input = baseInput({
      rebates: [
        rebate({
          rebateEarned: 287_408.09,
          rebateCollected: 287_408.0,
          collectionDate: new Date("2026-04-10"),
        }),
      ],
      existingAlerts: [
        {
          id: "reb-dust",
          alertType: "rebate_due",
          contractId: "c-3",
          vendorId: "vend-3",
          metadata: { dedupeKey: "rebate_due:c-3" },
          status: "new_alert",
        },
      ],
    })
    const { toCreate, toUpdate, toResolve } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
    expect(toUpdate).toEqual([])
    expect(toResolve).toEqual(["reb-dust"])
  })

  it("prints the outstanding in dollars and cents with thousands separators", () => {
    const { toCreate } = synthesizeAlertsForFacility(
      baseInput({ rebates: [rebate({ rebateEarned: 1_234_567.891 })] }),
    )
    expect(toCreate[0].description).toBe(
      "$1,234,567.89 in earned rebates pending collection from Acme.",
    )
  })

  it("resolves when the rebate is now collected", () => {
    const input = baseInput({
      rebates: [rebate({ rebateCollected: 5000, collectionDate: new Date("2026-04-10") })],
      existingAlerts: [
        {
          id: "reb-1",
          alertType: "rebate_due",
          contractId: "c-3",
          vendorId: "vend-3",
          metadata: { dedupeKey: "rebate_due:c-3" },
          status: "new_alert",
        },
      ],
    })
    const { toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual(["reb-1"])
  })
})

describe("synthesizer: payment_due", () => {
  const sched = (overrides: Partial<SynthPaymentSchedule> = {}): SynthPaymentSchedule => ({
    id: "s-1",
    contractId: "cap-1",
    contractName: "MRI Capital",
    vendorId: "vend-4",
    vendorName: "Imaging Corp",
    amount: 25000,
    dueDate: new Date("2026-04-25"),
    paidAt: null,
    ...overrides,
  })

  it("creates an alert within the lead window", () => {
    const input = baseInput({ paymentSchedules: [sched()] })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toHaveLength(1)
    expect(toCreate[0].alertType).toBe("payment_due")
  })

  it("marks past-due as high severity", () => {
    const input = baseInput({
      paymentSchedules: [sched({ dueDate: new Date("2026-04-10") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate[0].severity).toBe("high")
    expect(toCreate[0].title).toMatch(/past due/i)
  })

  it("skips fully-paid payments", () => {
    const input = baseInput({
      paymentSchedules: [sched({ paidAt: new Date("2026-04-15") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })

  it("skips payments too far in the future", () => {
    const input = baseInput({
      paymentSchedules: [sched({ dueDate: new Date("2026-12-01") })],
    })
    const { toCreate } = synthesizeAlertsForFacility(input)
    expect(toCreate).toEqual([])
  })
})

describe("synthesizer: whole engine", () => {
  it("is idempotent — running twice with the same state produces the same deltas", () => {
    const input = baseInput({
      cogRecords: [
        {
          id: "r1",
          poNumber: "PO-A",
          vendorId: "v1",
          vendorName: "V1",
          inventoryNumber: "SKU",
          inventoryDescription: "item",
          unitCost: 5000,
          quantity: 1,
          extendedPrice: 5000,
          contractPrice: null,
          matchStatus: "off_contract_item",
          transactionDate: new Date("2026-04-15"),
        },
      ],
      contracts: [
        {
          id: "c-exp",
          name: "Exp Contract",
          status: "active",
          expirationDate: new Date("2026-05-15"),
          annualValue: 10000,
          vendorId: "v2",
          vendorName: "V2",
          currentSpend: 0,
          tiers: [],
        },
      ],
    })

    const first = synthesizeAlertsForFacility(input)
    expect(first.toCreate.length).toBeGreaterThan(0)

    const existingAlerts: SynthExistingAlert[] = first.toCreate.map((a, i) => ({
      id: `new-${i}`,
      alertType: a.alertType,
      contractId: a.contractId ?? null,
      vendorId: a.vendorId ?? null,
      metadata: a.metadata,
      status: "new_alert",
    }))
    const second = synthesizeAlertsForFacility({ ...input, existingAlerts })
    expect(second.toCreate).toEqual([])
    expect(second.toResolve).toEqual([])
    expect(second.toUpdate).toEqual([])

    const roundTripped: SynthExistingAlert[] = first.toCreate.map((a, i) => ({
      id: `new-${i}`,
      alertType: a.alertType,
      contractId: a.contractId ?? null,
      vendorId: a.vendorId ?? null,
      metadata: JSON.parse(JSON.stringify(a.metadata)) as Record<string, unknown>,
      status: "read",
      title: a.title,
      description: a.description,
      severity: a.severity,
    }))
    const third = synthesizeAlertsForFacility({ ...input, existingAlerts: roundTripped })
    expect(third.toUpdate).toEqual([])
  })

  it("ignores existing alerts that don't carry a dedupeKey (legacy)", () => {
    const input = baseInput({
      existingAlerts: [
        {
          id: "legacy-1",
          alertType: "off_contract",
          contractId: null,
          vendorId: "v1",
          metadata: { somethingElse: true },
          status: "new_alert",
        },
      ],
    })
    const { toResolve } = synthesizeAlertsForFacility(input)
    expect(toResolve).toEqual([])
  })
})
