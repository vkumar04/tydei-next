import { describe, it, expect } from "vitest"
import {
  buildCptRateSchedule,
  rateAsOf,
  resolveCaseReimbursement as resolveCase,
  type PayorContractRatesRow,
} from "../cpt-rate-map"
import {
  effectivePayorContractStatus,
  isPayorContractInForce,
  payorContractEffectiveStatusWhere,
  payorContractTermContains,
} from "../payor-contract-term"
import type { Prisma } from "@/lib/generated/prisma/client"

const resolveCaseReimbursement = (...args: Parameters<typeof resolveCase>): number =>
  resolveCase(...args).amount

const CPT = "29881"
const TODAY = new Date("2026-12-02T15:00:00Z")

const contract2024 = {
  effectiveDate: new Date("2024-01-01"),
  expirationDate: new Date("2024-12-31"),
  cptRates: [{ cptCode: CPT, rate: 1000 }],
}
const contract2025 = {
  effectiveDate: new Date("2025-01-01"),
  expirationDate: new Date("2025-12-31"),
  cptRates: [{ cptCode: CPT, rate: 1200 }],
}

type TermRow = Omit<PayorContractRatesRow, "id" | "payorName" | "payorType"> &
  Partial<Pick<PayorContractRatesRow, "id" | "payorName" | "payorType">>

function withIdentity(contracts: TermRow[]): PayorContractRatesRow[] {
  return contracts.map((c, i) => ({
    id: `pc-${i}`,
    payorName: "Aetna",
    payorType: "commercial",
    ...c,
  }))
}

function price(
  contracts: TermRow[],
  caseDate: Date | null,
  stored = 0,
  today: Date = TODAY,
  payorClass: string | null = "Aetna PPO",
): number {
  return resolveCaseReimbursement(
    {
      storedReimbursement: stored,
      payorClass,
      payorContractId: null,
      primaryCptCode: CPT,
      procedureCptCodes: [],
    },
    buildCptRateSchedule(withIdentity(contracts)),
    caseDate,
    today,
  )
}

describe("rate selection honors the payor contract term", () => {
  it("prices a case inside the term with that contract", () => {
    expect(price([contract2024], new Date("2024-06-15"))).toBe(1000)
  })

  it("keeps pricing historical cases with a contract that has since expired", () => {
    expect(price([contract2024, contract2025], new Date("2024-03-01"))).toBe(1000)
    expect(price([contract2024, contract2025], new Date("2025-03-01"))).toBe(1200)
  })

  it("does not price a case after the contract expired", () => {
    expect(price([contract2024], new Date("2025-01-01"))).toBe(0)
    expect(price([contract2024], new Date("2026-11-01"))).toBe(0)
  })

  it("does not price a case before the contract took effect", () => {
    expect(price([contract2025], new Date("2024-12-31"))).toBe(0)
  })

  it("treats both term ends as inclusive calendar days", () => {
    expect(price([contract2024], new Date("2024-01-01"))).toBe(1000)
    expect(price([contract2024], new Date("2024-12-31"))).toBe(1000)
    expect(price([contract2024], new Date("2024-12-31T23:30:00Z"))).toBe(1000)
  })

  it("two overlapping undated-rate contracts keep the legacy highest-wins", () => {
    const overlap = {
      effectiveDate: new Date("2024-07-01"),
      expirationDate: new Date("2025-06-30"),
      cptRates: [{ cptCode: CPT, rate: 1500 }],
    }
    expect(price([contract2024, overlap], new Date("2024-03-01"))).toBe(1000)
    expect(price([contract2024, overlap], new Date("2024-09-01"))).toBe(1500)
    expect(price([contract2024, overlap], new Date("2025-08-01"))).toBe(0)
  })

  it("two overlapping contracts with dated rates take the latest rate effective by the case date", () => {
    const a = {
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2025-12-31"),
      cptRates: [{ cptCode: CPT, rate: 900, effectiveDate: "2024-01-01" }],
    }
    const b = {
      effectiveDate: new Date("2024-06-01"),
      expirationDate: new Date("2025-12-31"),
      cptRates: [{ cptCode: CPT, rate: 1100, effectiveDate: "2024-06-01" }],
    }
    expect(price([a, b], new Date("2024-03-01"))).toBe(900)
    expect(price([a, b], new Date("2024-08-01"))).toBe(1100)
  })

  it("a dated rate from an out-of-term contract never wins over the in-term one", () => {
    const expiredWithLaterRate = {
      effectiveDate: new Date("2023-01-01"),
      expirationDate: new Date("2023-12-31"),
      cptRates: [{ cptCode: CPT, rate: 5000, effectiveDate: "2023-01-01" }],
    }
    const current = {
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2026-12-31"),
      cptRates: [{ cptCode: CPT, rate: 1300, effectiveDate: "2024-01-01" }],
    }
    expect(price([expiredWithLaterRate, current], new Date("2025-05-05"))).toBe(1300)
  })

  it("treats a contract with no dates as open-ended", () => {
    const undated = { cptRates: [{ cptCode: CPT, rate: 700 }] }
    expect(price([undated], new Date("1999-01-01"))).toBe(700)
    expect(price([undated], new Date("2099-01-01"))).toBe(700)
    expect(
      price(
        [{ effectiveDate: null, expirationDate: "", cptRates: [{ cptCode: CPT, rate: 7 }] }],
        new Date("2024-01-01"),
      ),
    ).toBe(7)
  })

  it("prices an undated case with the contract in force today, else nothing", () => {
    const current = {
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2027-12-31"),
      cptRates: [{ cptCode: CPT, rate: 1400 }],
    }
    expect(price([contract2024, current], null)).toBe(1400)
    expect(price([contract2024, contract2025], null)).toBe(0)
  })

  it("an undated case still takes the earliest dated rate inside today's contract", () => {
    const multiYear = {
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2028-12-31"),
      cptRates: [
        { cptCode: CPT, rate: 100, effectiveDate: "2026-01-01" },
        { cptCode: CPT, rate: 200, effectiveDate: "2027-01-01" },
      ],
    }
    expect(price([multiYear], null)).toBe(100)
  })

  it("a stored reimbursement wins even when no contract covers the date", () => {
    expect(price([contract2024], new Date("2026-01-01"), 4321)).toBe(4321)
    expect(price([], null, 55)).toBe(55)
  })

  it("rateAsOf returns undefined, not a stale rate, when no term covers the date", () => {
    const buckets = buildCptRateSchedule(withIdentity([contract2024])).rates.get(CPT)
    expect(rateAsOf(buckets, new Date("2025-02-02"), TODAY)).toBeUndefined()
  })

  it("carries each contract's term onto its buckets", () => {
    const [bucket] = buildCptRateSchedule(withIdentity([contract2024])).rates.get(CPT)!
    expect(bucket!.termStart?.toISOString().slice(0, 10)).toBe("2024-01-01")
    expect(bucket!.termEnd?.toISOString().slice(0, 10)).toBe("2024-12-31")
  })

  it("term and payor filters compose: an in-term contract of the wrong class never prices the case", () => {
    const maInTerm = {
      id: "ma",
      payorName: "Aetna Medicare Advantage",
      payorType: "medicare_advantage" as const,
      effectiveDate: new Date("2025-01-01"),
      expirationDate: new Date("2025-12-31"),
      cptRates: [{ cptCode: CPT, rate: 800 }],
    }
    const commercialExpired = { ...contract2024, id: "com", payorName: "Aetna" }
    const contracts = [commercialExpired, maInTerm]
    const caseDate = new Date("2025-06-01")
    expect(price(contracts, caseDate, 0, TODAY, "Aetna PPO")).toBe(0)
    expect(price(contracts, caseDate, 0, TODAY, "Aetna Medicare Advantage")).toBe(800)
    expect(price(contracts, caseDate, 0, TODAY, "Medicare Advantage")).toBe(0)
    expect(price(contracts, new Date("2024-06-01"), 0, TODAY, "Aetna PPO")).toBe(1000)
    expect(price(contracts, new Date("2024-06-01"), 0, TODAY, "Aetna Medicare Advantage")).toBe(0)
  })
})

describe("payorContractTermContains", () => {
  it("accepts ISO strings as well as dates", () => {
    expect(
      payorContractTermContains(
        { effectiveDate: "2024-01-01T00:00:00.000Z", expirationDate: "2024-12-31" },
        new Date("2024-12-31"),
      ),
    ).toBe(true)
  })

  it("an invalid as-of date is never inside a term", () => {
    expect(payorContractTermContains({}, new Date("nope"))).toBe(false)
  })
})

describe("effectivePayorContractStatus", () => {
  const base = { effectiveDate: "2025-01-01", expirationDate: "2026-12-31" }

  it("keeps the stored status inside the term", () => {
    expect(effectivePayorContractStatus({ ...base, status: "active" }, TODAY)).toBe("active")
    expect(effectivePayorContractStatus({ ...base, status: "draft" }, TODAY)).toBe("draft")
  })

  it("reports expired once the expiration date has passed, whatever was stored", () => {
    const c = { status: "active", effectiveDate: "2024-01-01", expirationDate: "2026-12-01" }
    expect(effectivePayorContractStatus(c, TODAY)).toBe("expired")
    expect(isPayorContractInForce(c, TODAY)).toBe(false)
  })

  it("the expiration day itself is still in force", () => {
    const c = { status: "active", effectiveDate: "2024-01-01", expirationDate: "2026-12-02" }
    expect(effectivePayorContractStatus(c, TODAY)).toBe("active")
  })

  it("reports pending before the effective date", () => {
    const c = { status: "active", effectiveDate: "2027-01-01", expirationDate: "2027-12-31" }
    expect(effectivePayorContractStatus(c, TODAY)).toBe("pending")
  })
})

type Row = { status: string; effectiveDate: Date; expirationDate: Date }

function matches(row: Row, where: Prisma.PayorContractWhereInput): boolean {
  if (where.OR && !where.OR.some((w) => matches(row, w))) return false
  if (typeof where.status === "string" && row.status !== where.status) return false
  for (const field of ["effectiveDate", "expirationDate"] as const) {
    const f = where[field] as
      | { lt?: Date; lte?: Date; gt?: Date; gte?: Date }
      | undefined
    if (!f) continue
    const v = row[field].getTime()
    if (f.lt && !(v < f.lt.getTime())) return false
    if (f.lte && !(v <= f.lte.getTime())) return false
    if (f.gt && !(v > f.gt.getTime())) return false
    if (f.gte && !(v >= f.gte.getTime())) return false
  }
  return true
}

describe("payorContractEffectiveStatusWhere agrees with the in-memory helper", () => {
  const dates = ["2025-01-01", "2026-12-01", "2026-12-02", "2026-12-03", "2027-06-01"]
  const rows: Row[] = []
  for (const status of ["active", "expired", "pending", "draft"]) {
    for (const eff of dates) {
      for (const exp of dates) {
        if (exp < eff) continue
        rows.push({
          status,
          effectiveDate: new Date(eff),
          expirationDate: new Date(exp),
        })
      }
    }
  }

  it.each(["active", "expired", "pending", "draft"])("%s", (status) => {
    const where = payorContractEffectiveStatusWhere(status, TODAY)
    for (const row of rows) {
      expect(
        matches(row, where),
        `${row.status} ${row.effectiveDate.toISOString()} ${row.expirationDate.toISOString()}`,
      ).toBe(effectivePayorContractStatus(row, TODAY) === status)
    }
  })
})
