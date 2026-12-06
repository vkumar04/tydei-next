import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  contractFindUniqueOrThrowMock,
  contractFindUniqueMock,
  contractUpdateMock,
  facilityDeleteManyMock,
  facilityCreateManyMock,
  categoryDeleteManyMock,
  categoryCreateManyMock,
  amortDeleteManyMock,
  amortCreateManyMock,
  termUpdateMock,
  termFindUniqueMock,
  tierDeleteManyMock,
  tierCreateMock,
  termProductDeleteManyMock,
  termProductCreateManyMock,
  logAuditMock,
  recomputeVendorMock,
  recomputeScoreMock,
  recomputeAccrualMock,
} = vi.hoisted(() => ({
  contractFindUniqueOrThrowMock: vi.fn(),
  contractFindUniqueMock: vi.fn().mockResolvedValue({
    facilityId: "fac-1",
    contractFacilities: [],
  }),
  contractUpdateMock: vi.fn(),
  facilityDeleteManyMock: vi.fn(),
  facilityCreateManyMock: vi.fn(),
  categoryDeleteManyMock: vi.fn(),
  categoryCreateManyMock: vi.fn(),
  amortDeleteManyMock: vi.fn(),
  amortCreateManyMock: vi.fn(),
  termUpdateMock: vi.fn(),
  termFindUniqueMock: vi.fn(),
  tierDeleteManyMock: vi.fn(),
  tierCreateMock: vi.fn(),
  termProductDeleteManyMock: vi.fn(),
  termProductCreateManyMock: vi.fn(),
  logAuditMock: vi.fn(),
  recomputeVendorMock: vi.fn(),
  recomputeScoreMock: vi.fn(),
  recomputeAccrualMock: vi.fn(),
}))

vi.mock("@/lib/contracts/health-system-facilities", () => ({
  assertFacilitiesInHealthSystem: vi.fn(async () => {}),
  assertFacilitiesLinkableByCaller: vi.fn(async () => {}),
}))
vi.mock("@/lib/db", () => {
  const prisma = {
    contract: {
      findUniqueOrThrow: contractFindUniqueOrThrowMock,
      findUnique: contractFindUniqueMock,
      update: contractUpdateMock,
    },
    contractFacility: {
      deleteMany: facilityDeleteManyMock,
      createMany: facilityCreateManyMock,
    },
    contractProductCategory: {
      deleteMany: categoryDeleteManyMock,
      createMany: categoryCreateManyMock,
    },
    contractAmortizationSchedule: {
      deleteMany: amortDeleteManyMock,
      createMany: amortCreateManyMock,
    },
    vendorRenewalStageOverride: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    contractTerm: {
      update: termUpdateMock,
      findUnique: termFindUniqueMock,
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ contractId: "c-1" }),
    },
    contractTier: {
      deleteMany: tierDeleteManyMock,
      create: tierCreateMock,
    },
    contractTermProduct: {
      deleteMany: termProductDeleteManyMock,
      createMany: termProductCreateManyMock,
    },
    productCategory: {
      findMany: vi.fn().mockResolvedValue([{ id: "cat-1" }, { id: "cat-2" }]),
    },
  }
  return {
    prisma: {
      ...prisma,
      $transaction: <T,>(fn: (tx: typeof prisma) => Promise<T>) => fn(prisma),
    },
  }
})
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  }),
}))
vi.mock("@/lib/audit", () => ({
  logAudit: logAuditMock,
}))
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: recomputeVendorMock,
}))
vi.mock("@/lib/actions/contracts/scoring", () => ({
  recomputeContractScore: recomputeScoreMock,
}))
vi.mock("@/lib/actions/contracts/recompute-accrual", () => ({
  recomputeAccrualForContract: recomputeAccrualMock,
}))
vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(v: T) => v,
}))
vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
  contractsOwnedByFacility: () => ({}),
  facilityScopeClause: () => ({}),
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { updateContract } from "@/lib/actions/contracts/update"
import {
  updateContractTerm,
  upsertContractTiers,
} from "@/lib/actions/contract-terms"

const baseline = {
  id: "c-1",
  vendorId: "v-1",
  contractType: "tie_in" as const,
  name: "BEGINNING-NAME",
  capitalCost: 100_000,
  downPayment: 0,
  interestRate: 0.05,
  termMonths: 36,
  paymentCadence: "monthly" as const,
  amortizationShape: "symmetrical" as const,
}

beforeEach(() => {
  vi.clearAllMocks()
  contractFindUniqueOrThrowMock.mockResolvedValue({ id: baseline.id, status: "active", expirationDate: new Date("2027-12-31") })
  contractUpdateMock.mockImplementation(({ data }) =>
    Promise.resolve({ ...baseline, ...data }),
  )
  termUpdateMock.mockResolvedValue({
    id: "term-1",
    contractId: baseline.id,
    tiers: [],
  })
  termFindUniqueMock.mockResolvedValue({ contractId: baseline.id })
  tierDeleteManyMock.mockResolvedValue({ count: 0 })
  tierCreateMock.mockImplementation(({ data }) =>
    Promise.resolve({ id: "tier-new", ...data }),
  )
  facilityDeleteManyMock.mockResolvedValue({ count: 0 })
  facilityCreateManyMock.mockResolvedValue({ count: 0 })
  categoryDeleteManyMock.mockResolvedValue({ count: 0 })
  categoryCreateManyMock.mockResolvedValue({ count: 0 })
  amortDeleteManyMock.mockResolvedValue({ count: 0 })
  amortCreateManyMock.mockResolvedValue({ count: 0 })
  termProductDeleteManyMock.mockResolvedValue({ count: 0 })
  termProductCreateManyMock.mockResolvedValue({ count: 0 })
  logAuditMock.mockResolvedValue(undefined)
  recomputeVendorMock.mockResolvedValue(undefined)
  recomputeScoreMock.mockResolvedValue(undefined)
  recomputeAccrualMock.mockResolvedValue({ deleted: 0, inserted: 0 })
})

describe("contract edit save persists every field domain", () => {
  it("persists every field domain on a contract edit (Charles iMessage 2026-04-20)", async () => {
    await updateContract("c-1", {
      name: "EDITED-NAME",
      contractNumber: "EDITED-123",
      vendorId: "v-2",
      contractType: "tie_in",
      status: "active",
      description: "Edited description",
      notes: "Edited notes",
      gpoAffiliation: "HPG",

      effectiveDate: "2025-01-01",
      expirationDate: "2028-01-01",
      autoRenewal: true,
      terminationNoticeDays: 60,

      totalValue: 1_234_567,
      annualValue: 411_522.33,
      performancePeriod: "quarterly",
      rebatePayPeriod: "quarterly",

      isMultiFacility: true,
      isGrouped: false,
      facilityIds: ["fac-1", "fac-2"],
      additionalFacilityIds: ["fac-3"],
      categoryIds: ["cat-1", "cat-2"],

      amortizationShape: "symmetrical",
    })

    await updateContractTerm("term-1", {
      termName: "EDITED-TERM",
      termType: "spend_rebate",
      baselineType: "spend_based",
      evaluationPeriod: "quarterly",
      paymentTiming: "annual",
      appliesTo: "specific_categories",
      rebateMethod: "marginal",
      effectiveStart: "2025-01-01",
      effectiveEnd: "2028-01-01",
      spendBaseline: 100_000,
      volumeBaseline: 999,
      growthBaselinePercent: 12.5,
      desiredMarketShare: 65,
      scopedCategoryIds: ["cat-1"],
      minimumPurchaseCommitment: 250_000,
    })

    await upsertContractTiers("term-1", [
      {
        tierNumber: 1,
        spendMin: 0,
        spendMax: 500_000,
        rebateType: "percent_of_spend",
        rebateValue: 0.05,
      },
      {
        tierNumber: 2,
        spendMin: 500_000,
        rebateType: "percent_of_spend",
        rebateValue: 0.07,
      },
    ])

    expect(contractUpdateMock).toHaveBeenCalledTimes(1)
    const contractData = contractUpdateMock.mock.calls[0][0].data as Record<
      string,
      unknown
    >

    expect(contractData.name).toBe("EDITED-NAME")
    expect(contractData.contractNumber).toBe("EDITED-123")
    expect(contractData.contractType).toBe("tie_in")
    expect(contractData.status).toBe("active")
    expect(contractData.description).toBe("Edited description")
    expect(contractData.notes).toBe("Edited notes")
    expect(contractData.gpoAffiliation).toBe("HPG")

    expect((contractData.effectiveDate as Date).toISOString().slice(0, 10)).toBe(
      "2025-01-01",
    )
    expect(
      (contractData.expirationDate as Date).toISOString().slice(0, 10),
    ).toBe("2028-01-01")
    expect(contractData.autoRenewal).toBe(true)
    expect(contractData.terminationNoticeDays).toBe(60)

    expect(contractData.totalValue).toBe(1_234_567)
    expect(contractData.annualValue).toBe(411_522.33)
    expect(contractData.performancePeriod).toBe("quarterly")
    expect(contractData.rebatePayPeriod).toBe("quarterly")

    expect(contractData.isGrouped).toBe(false)
    expect(contractData.isMultiFacility).toBeDefined()

    expect(contractData.amortizationShape).toBe("symmetrical")

    expect(facilityCreateManyMock).toHaveBeenCalledWith({
      data: [
        { contractId: "c-1", facilityId: "fac-1" },
        { contractId: "c-1", facilityId: "fac-2" },
      ],
    })
    expect(categoryCreateManyMock).toHaveBeenCalledWith({
      data: [
        { contractId: "c-1", productCategoryId: "cat-1" },
        { contractId: "c-1", productCategoryId: "cat-2" },
      ],
    })

    const facilityCreateCalls = facilityCreateManyMock.mock.calls.map(
      (c) => c[0] as { data: Array<{ facilityId: string }> },
    )
    const allAddedFacilityIds = facilityCreateCalls.flatMap((c) =>
      c.data.map((row) => row.facilityId),
    )
    expect(allAddedFacilityIds).toContain("fac-3")

    expect(termUpdateMock).toHaveBeenCalledTimes(1)
    const termData = termUpdateMock.mock.calls[0][0].data as Record<
      string,
      unknown
    >
    expect(termData.termName).toBe("EDITED-TERM")
    expect(termData.termType).toBe("spend_rebate")
    expect(termData.baselineType).toBe("spend_based")
    expect(termData.evaluationPeriod).toBe("quarterly")
    expect(termData.paymentTiming).toBe("annual")
    expect(termData.appliesTo).toBe("specific_categories")
    expect(termData.rebateMethod).toBe("marginal")
    expect((termData.effectiveStart as Date).toISOString().slice(0, 10)).toBe(
      "2025-01-01",
    )
    expect((termData.effectiveEnd as Date).toISOString().slice(0, 10)).toBe(
      "2028-01-01",
    )
    expect(termData.spendBaseline).toBe(100_000)
    expect(termData.volumeBaseline).toBe(999)
    expect(termData.growthBaselinePercent).toBe(12.5)
    expect(termData.desiredMarketShare).toBe(65)
    expect(termData.minimumPurchaseCommitment).toBe(250_000)
    expect(termData.categories).toEqual(["cat-1"])

    expect(tierDeleteManyMock).toHaveBeenCalledWith({
      where: { termId: "term-1" },
    })
    expect(tierCreateMock).toHaveBeenCalledTimes(2)
    const tier1 = tierCreateMock.mock.calls[0][0].data as Record<string, unknown>
    const tier2 = tierCreateMock.mock.calls[1][0].data as Record<string, unknown>
    expect(tier1.tierNumber).toBe(1)
    expect(tier1.spendMin).toBe(0)
    expect(tier1.spendMax).toBe(500_000)
    expect(tier1.rebateType).toBe("percent_of_spend")
    expect(tier1.rebateValue).toBe(0.05)
    expect(tier2.tierNumber).toBe(2)
    expect(tier2.spendMin).toBe(500_000)
    expect(tier2.rebateValue).toBe(0.07)
  })
})
