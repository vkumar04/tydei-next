import { describe, it, expect, vi, beforeEach } from "vitest"

const { contractFindFirstMock, requireVendorMock } = vi.hoisted(() => ({
  contractFindFirstMock: vi.fn(),
  requireVendorMock: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
    divisionScopeWhere: vi.fn(async () => ({})),
    requireVendorDivisionScope: vi.fn(async () => ({
      ...(await auth.requireVendor()),
      divisionIds: undefined,
    })),
  }
})
vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirst: contractFindFirstMock },
    dividendProposal: { findFirst: vi.fn() },
    contractDcfLink: { upsert: vi.fn(), deleteMany: vi.fn() },
  },
}))

vi.mock("@/lib/actions/auth", () => ({ requireVendor: requireVendorMock }))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { getContractDcfBundle } from "@/lib/actions/contract-dcf-links"
import { projectRebateAccrualSchedule } from "@/lib/contracts/rebate-accrual-schedule"
import type { ContractRebateLadder } from "@/lib/actions/contract-dcf-links"

interface TierRow {
  tierNumber: number
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType: string
}

interface TermRow {
  termName: string | null
  termType: string
  rebateMethod: string | null
  boundaryRule: string | null
  evaluationPeriod: string
  spendBaseline?: number | null
  growthOnly?: boolean | null
  periodCap?: number | null
  tiers: TierRow[]
}

function term(overrides: Partial<TermRow> = {}): TermRow {
  return {
    termName: "Volume rebate",
    termType: "spend_rebate",
    rebateMethod: "cumulative",
    boundaryRule: "exclusive",
    evaluationPeriod: "annual",
    spendBaseline: null,
    growthOnly: false,
    periodCap: null,
    tiers: [],
    ...overrides,
  }
}

function mockContract(
  terms: TermRow[],
  opts: { annualValue?: number; totalValue?: number } = {},
) {
  contractFindFirstMock.mockResolvedValueOnce({ id: "c-1" })
  contractFindFirstMock.mockResolvedValueOnce({
    totalValue: opts.totalValue ?? 0,
    annualValue: opts.annualValue ?? 4_000_000,
    effectiveDate: new Date("2025-01-01T00:00:00.000Z"),
    expirationDate: new Date("2028-01-01T00:00:00.000Z"),
    terms,
    dcfLinks: [],
  })
}

function expectLadder(ladder: ContractRebateLadder | null): ContractRebateLadder {
  expect(ladder).not.toBeNull()
  if (ladder === null) throw new Error("expected a ladder")
  return ladder
}

function yearOneRebate(
  ladder: ContractRebateLadder,
  baseAnnualSpend: number,
): number {
  const schedule = projectRebateAccrualSchedule({
    tiers: ladder.tiers,
    periodProjections: [{ periodNumber: 1, projectedSpend: baseAnnualSpend }],
    method: ladder.rebateMethod,
    boundaryRule: ladder.boundaryRule,
    spendBaseline: ladder.spendBaseline,
    growthOnly: ladder.growthOnly,
    periodCap: ladder.annualSpendCap,
  })
  return schedule[0].projectedRebate
}

beforeEach(() => {
  vi.clearAllMocks()
  requireVendorMock.mockResolvedValue({
    vendor: { id: "vendor-1" },
    user: { id: "u-1" },
  })
})

describe("getContractDcfBundle ladder — rebate units", () => {
  it("maps a fixed_rebate tier to fixedRebateAmount dollars, not a percent", async () => {
    mockContract([
      {
        ...term(),
        tiers: [
          {
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 30_000,
            rebateType: "fixed_rebate",
          },
        ],
      },
    ])

    const { ladder } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(l.tiers).toHaveLength(1)
    expect(l.tiers[0]).toEqual({
      spendMin: 0,
      spendMax: null,
      rebateValue: 0,
      fixedRebateAmount: 30_000,
    })
  })

  it("REGRESSION: a $30k fixed_rebate projects $30,000 in year 1, not $1.2B", async () => {
    mockContract(
      [
        {
          ...term(),
          tiers: [
            {
              tierNumber: 1,
              spendMin: 0,
              spendMax: null,
              rebateValue: 30_000,
              rebateType: "fixed_rebate",
            },
          ],
        },
      ],
      { annualValue: 4_000_000 },
    )

    const { ladder, baseAnnualSpend } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(baseAnnualSpend).toBe(4_000_000)
    expect(yearOneRebate(l, baseAnnualSpend)).toBe(30_000)
    expect(yearOneRebate(l, baseAnnualSpend)).not.toBe(1_200_000_000)
  })

  it("scales a percent_of_spend fraction to engine percent", async () => {
    mockContract([
      {
        ...term(),
        tiers: [
          {
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.04,
            rebateType: "percent_of_spend",
          },
        ],
      },
    ])

    const { ladder, baseAnnualSpend } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(l.tiers[0]).toEqual({
      spendMin: 0,
      spendMax: null,
      rebateValue: 4,
      fixedRebateAmount: null,
    })
    expect(yearOneRebate(l, baseAnnualSpend)).toBe(160_000)
  })

  it.each(["fixed_rebate_per_unit", "per_procedure_rebate"])(
    "yields a null ladder when every tier is %s (unit-driven, unpayable on spend)",
    async (rebateType) => {
      mockContract([
        {
          ...term(),
          tiers: [
            {
              tierNumber: 1,
              spendMin: 0,
              spendMax: 1_000_000,
              rebateValue: 25,
              rebateType,
            },
            {
              tierNumber: 2,
              spendMin: 1_000_000,
              spendMax: null,
              rebateValue: 40,
              rebateType,
            },
          ],
        },
      ])

      const { ladder } = await getContractDcfBundle("c-1")
      expect(ladder).toBeNull()
    },
  )

  it("skips the unpayable unit-driven term and takes the next payable one", async () => {
    mockContract([
      {
        ...term({ termName: "Per-procedure" }),
        tiers: [
          {
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 25,
            rebateType: "per_procedure_rebate",
          },
        ],
      },
      {
        ...term({ termName: "Spend tiers" }),
        tiers: [
          {
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.03,
            rebateType: "percent_of_spend",
          },
        ],
      },
    ])

    const { ladder } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(l.termName).toBe("Spend tiers")
    expect(l.tiers[0].rebateValue).toBe(3)
  })
})

describe("getContractDcfBundle ladder — baseline / growth / cap plumbing", () => {
  const percentTier: TierRow = {
    tierNumber: 1,
    spendMin: 0,
    spendMax: null,
    rebateValue: 0.05,
    rebateType: "percent_of_spend",
  }

  it("annualizes a quarterly periodCap by ×4 and carries baseline + growthOnly", async () => {
    mockContract([
      {
        ...term({
          evaluationPeriod: "quarterly",
          spendBaseline: 1_000_000,
          growthOnly: true,
          periodCap: 250_000,
        }),
        tiers: [percentTier],
      },
    ])

    const { ladder } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(l.spendBaseline).toBe(1_000_000)
    expect(l.growthOnly).toBe(true)
    expect(l.annualSpendCap).toBe(1_000_000)
  })

  it("passes an annual periodCap through ×1", async () => {
    mockContract([
      {
        ...term({
          evaluationPeriod: "annual",
          spendBaseline: null,
          growthOnly: false,
          periodCap: 500_000,
        }),
        tiers: [percentTier],
      },
    ])

    const { ladder } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(l.annualSpendCap).toBe(500_000)
    expect(l.spendBaseline).toBeNull()
    expect(l.growthOnly).toBe(false)
  })

  it("actually narrows the projection: cap then baseline reach the engine", async () => {
    mockContract(
      [
        {
          ...term({
            evaluationPeriod: "quarterly",
            spendBaseline: 1_000_000,
            growthOnly: true,
            periodCap: 250_000,
          }),
          tiers: [percentTier],
        },
      ],
      { annualValue: 4_000_000 },
    )

    const { ladder, baseAnnualSpend } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(yearOneRebate(l, baseAnnualSpend)).toBe(0)
  })

  it("defaults baseline/growth/cap when the columns are ABSENT (undefined, not null)", async () => {
    const bare: TermRow = {
      termName: "No optional columns",
      termType: "spend_rebate",
      rebateMethod: "cumulative",
      boundaryRule: "exclusive",
      evaluationPeriod: "annual",
      tiers: [percentTier],
    }
    expect("spendBaseline" in bare).toBe(false)
    expect("periodCap" in bare).toBe(false)

    mockContract([bare], { annualValue: 4_000_000 })

    const { ladder, baseAnnualSpend } = await getContractDcfBundle("c-1")
    const l = expectLadder(ladder)

    expect(l.spendBaseline).toBeNull()
    expect(Number.isNaN(Number(l.spendBaseline))).toBe(false)
    expect(l.growthOnly).toBe(false)
    expect(l.annualSpendCap).toBeNull()
    expect(Number.isNaN(Number(l.annualSpendCap))).toBe(false)

    expect(yearOneRebate(l, baseAnnualSpend)).toBe(200_000)
  })
})
