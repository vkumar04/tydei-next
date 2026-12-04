import { describe, it, expect } from "vitest"
import {
  contractLifecycleBucket,
  countContractLifecycle,
  daysUntilExpiration,
  displayContractStatus,
  effectiveContractStatus,
  effectiveStatusWhere,
  CONTRACT_EXPIRING_WINDOW_DAYS,
  CONTRACTS_HERO_EXPIRING_WINDOW_DAYS,
  COMPARE_EXPIRING_SOON_WINDOW_DAYS,
  isCompareExpiringSoon,
  EXPIRING_SEVERITY_HIGH_DAYS,
  EXPIRING_SEVERITY_MEDIUM_DAYS,
  classifyExpirationSeverity,
  isWithinExpiringWindow,
  inForceContractWhere,
  isContractInForce,
  statusAfterExpirationChange,
  isExpiringWithin,
  type ContractLifecycleInput,
  type EffectiveContractStatus,
} from "../lifecycle-status"
import { EVERGREEN_DATE } from "../evergreen"
import { computeDashboardKPIs } from "@/lib/dashboard/kpi-calc"
import { computeContractLifecycleDistribution } from "@/lib/reports/lifecycle"

const ref = new Date("2026-12-01T15:00:00Z")
const DAY = 24 * 60 * 60 * 1000
const utcDay = (iso: string) => new Date(`${iso}T00:00:00Z`)
const inDays = (n: number) => new Date(ref.getTime() + n * DAY)

const c = (
  status: string,
  expirationDate: Date | null,
  effectiveDate: Date | null = utcDay("2024-01-01"),
): ContractLifecycleInput => ({ status, expirationDate, effectiveDate })

describe("the expiring window and its severity ladder", () => {
  it("is 90 days, inclusive, from today", () => {
    expect(CONTRACT_EXPIRING_WINDOW_DAYS).toBe(90)
    expect(isWithinExpiringWindow(0)).toBe(true)
    expect(isWithinExpiringWindow(90)).toBe(true)
    expect(isWithinExpiringWindow(91)).toBe(false)
    expect(isWithinExpiringWindow(-1)).toBe(false)
    expect(isWithinExpiringWindow(180, 180)).toBe(true)
    expect(isWithinExpiringWindow(181, 180)).toBe(false)
  })

  it("keeps the per-surface windows: contracts hero 30, compare 0 < days < 180", () => {
    expect(CONTRACTS_HERO_EXPIRING_WINDOW_DAYS).toBe(30)
    expect(COMPARE_EXPIRING_SOON_WINDOW_DAYS).toBe(180)
    expect(isCompareExpiringSoon(0)).toBe(false)
    expect(isCompareExpiringSoon(1)).toBe(true)
    expect(isCompareExpiringSoon(179)).toBe(true)
    expect(isCompareExpiringSoon(180)).toBe(false)
  })

  it("rates 14 days or less high, 30 or less medium, the rest of the window low", () => {
    expect(EXPIRING_SEVERITY_HIGH_DAYS).toBe(14)
    expect(EXPIRING_SEVERITY_MEDIUM_DAYS).toBe(30)
    expect(classifyExpirationSeverity(0)).toBe("high")
    expect(classifyExpirationSeverity(14)).toBe("high")
    expect(classifyExpirationSeverity(15)).toBe("medium")
    expect(classifyExpirationSeverity(30)).toBe("medium")
    expect(classifyExpirationSeverity(31)).toBe("low")
    expect(classifyExpirationSeverity(90)).toBe("low")
  })
})

describe("daysUntilExpiration", () => {
  it("matches the renewals table for the MAKO contract", () => {
    expect(daysUntilExpiration(utcDay("2026-10-13"), ref)).toBe(-49)
  })

  it("keeps a contract in force through its expiration date", () => {
    expect(daysUntilExpiration(utcDay("2026-12-01"), ref)).toBe(0)
    expect(daysUntilExpiration(utcDay("2026-11-30"), ref)).toBe(-1)
  })

  it("accepts serialized ISO strings", () => {
    expect(daysUntilExpiration("2026-10-13T00:00:00.000Z", ref)).toBe(-49)
  })
})

describe("effectiveContractStatus", () => {
  it("reports a stored-active contract past its expiration date as expired", () => {
    expect(effectiveContractStatus(c("active", utcDay("2026-10-13")), ref)).toBe(
      "expired",
    )
  })

  it("is still active/expiring on the expiration date itself", () => {
    expect(effectiveContractStatus(c("active", utcDay("2026-12-01")), ref)).toBe(
      "expiring",
    )
  })

  it("flips active to expiring inside the 90-day window", () => {
    expect(effectiveContractStatus(c("active", inDays(90)), ref)).toBe("expiring")
    expect(effectiveContractStatus(c("active", inDays(91)), ref)).toBe("active")
  })

  it("keeps a stored expiring contract expiring until it lapses", () => {
    expect(effectiveContractStatus(c("expiring", inDays(200)), ref)).toBe("expiring")
    expect(effectiveContractStatus(c("expiring", inDays(91)), ref)).toBe("expiring")
    expect(effectiveContractStatus(c("expiring", inDays(90)), ref)).toBe("expiring")
    expect(effectiveContractStatus(c("expiring", inDays(-2)), ref)).toBe("expired")
  })

  it("never resurrects a stored expired contract", () => {
    expect(effectiveContractStatus(c("expired", inDays(400)), ref)).toBe("expired")
  })

  it("leaves draft and pending alone whatever the dates say", () => {
    expect(effectiveContractStatus(c("draft", inDays(-30)), ref)).toBe("draft")
    expect(effectiveContractStatus(c("pending", inDays(400)), ref)).toBe("pending")
  })

  it("treats evergreen and missing expiration as active", () => {
    expect(effectiveContractStatus(c("active", EVERGREEN_DATE), ref)).toBe("active")
    expect(effectiveContractStatus(c("active", null), ref)).toBe("active")
  })
})

describe("displayContractStatus", () => {
  it("derives contract statuses and passes submission statuses through", () => {
    expect(displayContractStatus(c("active", inDays(-1)), ref)).toBe("expired")
    expect(displayContractStatus(c("revision_requested", inDays(-1)), ref)).toBe(
      "revision_requested",
    )
  })
})

describe("contractLifecycleBucket", () => {
  it("promotes date-live draft/pending to active or expiring", () => {
    expect(contractLifecycleBucket(c("draft", inDays(400)), ref)).toBe("active")
    expect(contractLifecycleBucket(c("pending", inDays(30)), ref)).toBe("expiring")
  })

  it("buckets not-yet-effective draft/pending as other", () => {
    expect(contractLifecycleBucket(c("draft", inDays(400), inDays(10)), ref)).toBe(
      "other",
    )
    expect(contractLifecycleBucket(c("pending", null, null), ref)).toBe("other")
  })

  it("buckets a lapsed draft as expired", () => {
    expect(contractLifecycleBucket(c("draft", inDays(-10)), ref)).toBe("expired")
  })

  it("buckets unknown statuses as other", () => {
    expect(contractLifecycleBucket(c("terminated", inDays(400)), ref)).toBe("other")
  })
})

describe("isExpiringWithin", () => {
  it("counts only in-force contracts inside the window", () => {
    expect(isExpiringWithin(c("active", inDays(0)), 30, ref)).toBe(true)
    expect(isExpiringWithin(c("expiring", inDays(30)), 30, ref)).toBe(true)
    expect(isExpiringWithin(c("active", inDays(31)), 30, ref)).toBe(false)
    expect(isExpiringWithin(c("active", inDays(-1)), 30, ref)).toBe(false)
    expect(isExpiringWithin(c("expired", inDays(10)), 30, ref)).toBe(false)
    expect(isExpiringWithin(c("draft", inDays(10), inDays(5)), 30, ref)).toBe(false)
  })
})

describe("effectiveStatusWhere agrees with effectiveContractStatus", () => {
  type Row = { status: string; expirationDate: Date }
  type Clause = Record<string, unknown>

  function matches(row: Row, where: Clause): boolean {
    return Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as Clause[]).some((w) => matches(row, w))
      if (key === "status") {
        if (typeof cond === "string") return row.status === cond
        return ((cond as { in: string[] }).in).includes(row.status)
      }
      if (key === "expirationDate") {
        const { lte, gt } = cond as { lte?: Date; gt?: Date }
        const t = row.expirationDate.getTime()
        if (lte && t > lte.getTime()) return false
        if (gt && t <= gt.getTime()) return false
        return true
      }
      throw new Error(`unexpected key ${key}`)
    })
  }

  const statuses = ["active", "expiring", "expired", "draft", "pending"]
  const offsets = [-400, -49, -2, -1, 0, 1, 30, 89, 90, 91, 200, 400]
  const rows: Row[] = statuses.flatMap((status) =>
    offsets.map((d) => ({
      status,
      expirationDate: new Date(utcDay("2026-12-01").getTime() + d * DAY),
    })),
  )
  const effective: EffectiveContractStatus[] = [
    "active",
    "expiring",
    "expired",
    "draft",
    "pending",
  ]

  for (const target of effective) {
    it(`selects exactly the rows displayed as ${target}`, () => {
      const where = effectiveStatusWhere(target, ref) as Clause
      for (const row of rows) {
        expect(matches(row, where)).toBe(
          effectiveContractStatus(row, ref) === target,
        )
      }
    })
  }
})

describe("prod regression: MAKO expired 2026-10-13, seen 2026-12-01", () => {
  const portfolio = [
    c("active", utcDay("2026-10-13")),
    c("active", utcDay("2027-09-30")),
    c("active", utcDay("2028-01-31")),
    c("active", utcDay("2028-06-30")),
    c("active", EVERGREEN_DATE),
  ]

  it("the list badge, hero, dashboard KPI and lifecycle chart agree", () => {
    const badges = portfolio.map((p) => effectiveContractStatus(p, ref))
    expect(badges.filter((b) => b === "active")).toHaveLength(4)
    expect(badges[0]).toBe("expired")

    const counts = countContractLifecycle(portfolio, ref)
    expect(counts).toEqual({ active: 4, expiring: 0, expired: 1, other: 0 })

    const kpi = computeDashboardKPIs({
      contracts: portfolio.map((p) => ({
        status: p.status,
        totalValue: 0,
        expirationDate: p.expirationDate as Date,
        effectiveDate: p.effectiveDate as Date,
      })),
      totalSpendYTD: 0,
      onContractSpendYTD: 0,
      rebateAgg: {
        earnedYTD: 0,
        collectedYTD: 0,
        collectedOfEarnedYTD: 0,
        earnedLifetime: 0,
        collectedLifetime: 0,
        collectedOfEarnedLifetime: 0,
      },
      pendingAlerts: 0,
      referenceDate: ref,
    })
    expect(kpi.activeContractsCount).toBe(counts.active)

    const pie = computeContractLifecycleDistribution(
      portfolio.map((p) => ({
        status: "active",
        expirationDate: p.expirationDate as Date,
        effectiveDate: p.effectiveDate as Date,
      })),
      ref,
    )
    expect(pie).toEqual(counts)
  })
})

describe("inForceContractWhere / isContractInForce", () => {
  const cases: Array<[string, ContractLifecycleInput, boolean]> = [
    ["stored active, far from expiry", { status: "active", expirationDate: inDays(400) }, true],
    ["stored active, inside the expiring window", { status: "active", expirationDate: inDays(30) }, true],
    ["stored expiring", { status: "expiring", expirationDate: inDays(10) }, true],
    ["stored active, lapsed last week", { status: "active", expirationDate: inDays(-7) }, false],
    ["stored expired", { status: "expired", expirationDate: inDays(100) }, false],
    ["draft", { status: "draft", expirationDate: inDays(100) }, false],
  ]

  for (const [label, contract, expected] of cases) {
    it(`${label} → ${expected ? "in force" : "not in force"}`, () => {
      expect(isContractInForce(contract, ref)).toBe(expected)
      const where = inForceContractWhere(ref)
      const statuses = (where.status as { in: string[] }).in
      const gt = (where.expirationDate as { gt: Date }).gt
      const exp = contract.expirationDate as Date
      expect(statuses.includes(contract.status) && exp.getTime() > gt.getTime()).toBe(expected)
    })
  }
})

describe("statusAfterExpirationChange", () => {
  const prev = inDays(-10)

  it("reactivates a stored-expired contract whose end date moves out past the window", () => {
    expect(
      statusAfterExpirationChange({ storedStatus: "expired", requestedStatus: "expired", previousExpiration: prev, nextExpiration: inDays(400), referenceDate: ref }),
    ).toBe("active")
  })

  it("moves a stored-expired contract to expiring when the new end date is inside the window", () => {
    expect(
      statusAfterExpirationChange({ storedStatus: "expired", requestedStatus: undefined, previousExpiration: prev, nextExpiration: inDays(30), referenceDate: ref }),
    ).toBe("expiring")
  })

  it("respects an explicit status change in the same save", () => {
    expect(
      statusAfterExpirationChange({ storedStatus: "expired", requestedStatus: "draft", previousExpiration: prev, nextExpiration: inDays(400), referenceDate: ref }),
    ).toBeUndefined()
  })

  it("leaves active, draft and pending contracts alone", () => {
    for (const storedStatus of ["active", "draft", "pending"]) {
      expect(
        statusAfterExpirationChange({ storedStatus, requestedStatus: undefined, previousExpiration: prev, nextExpiration: inDays(400), referenceDate: ref }),
      ).toBeUndefined()
    }
  })

  it("does nothing when the end date is unchanged", () => {
    expect(
      statusAfterExpirationChange({ storedStatus: "expired", requestedStatus: undefined, previousExpiration: prev, nextExpiration: new Date(prev), referenceDate: ref }),
    ).toBeUndefined()
  })
})
