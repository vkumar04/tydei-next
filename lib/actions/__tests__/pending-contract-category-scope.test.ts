import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FakeTables } from "@/lib/categories/__tests__/fake-category-db"

const state = vi.hoisted(() => ({
  tables: null as FakeTables | null,
  reachedDivision: 0,
}))

vi.mock("@/lib/db", async () => {
  const { createFakeCategoryDb } = await import("@/lib/categories/__tests__/fake-category-db")
  const prisma = new Proxy(
    {},
    {
      get: (_t, key: string) =>
        key === "productCategory" ? createFakeCategoryDb(state.tables!).productCategory : undefined,
    },
  )
  return { prisma }
})
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "v-1", name: "Vendor" },
    user: { id: "u-1" },
    divisionIds: null,
  })),
}))
vi.mock("@/lib/divisions/submission-division", () => ({
  resolveSubmissionDivision: vi.fn(async () => {
    state.reachedDivision++
    throw new Error("reached-division")
  }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/actions/auth", () => ({ requireFacility: vi.fn() }))
vi.mock("@/lib/actions/notifications", () => ({
  notifyFacilityOfPendingContract: vi.fn(),
  notifyVendorOfPendingDecision: vi.fn(),
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { createPendingContract } from "@/lib/actions/pending-contracts"
import { resolveCategoryIdsToNames } from "@/lib/contracts/resolve-category-names"
import { seedTables } from "@/lib/categories/__tests__/fake-category-db"

const submission = (scopedCategoryIds: string[]) => ({
  vendorId: "v-1",
  vendorName: "Vendor",
  facilityId: "fac-a",
  contractName: "Vendor deal",
  contractType: "usage" as const,
  terms: [
    {
      termName: "Spend",
      termType: "spend_rebate",
      scopedCategoryIds,
      tiers: [{ tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 0.02 }],
    },
  ],
})

beforeEach(() => {
  state.tables = seedTables()
  state.reachedDivision = 0
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("vendor-submitted pending contracts pick global categories only", () => {
  it("a global category id passes the submission check", async () => {
    await expect(createPendingContract(submission(["g-spine"]))).rejects.toThrow("reached-division")
    expect(state.reachedDivision).toBe(1)
  })

  it("a facility-private category id is rejected, even the target facility's own", async () => {
    await expect(createPendingContract(submission(["a-wound"]))).rejects.toThrow(
      /isn't available for this contract/,
    )
    await expect(createPendingContract(submission(["b-secret"]))).rejects.toThrow(
      /isn't available for this contract/,
    )
    expect(state.reachedDivision).toBe(0)
  })

  it("on approval the submitted global category keeps its name for the approving facility", async () => {
    expect(await resolveCategoryIdsToNames(["g-spine"], "fac-a")).toEqual(["Spine"])
  })

  it("on approval a foreign private id never resolves to its name", async () => {
    expect(await resolveCategoryIdsToNames(["b-secret"], "fac-a")).toEqual(["b-secret"])
  })
})
