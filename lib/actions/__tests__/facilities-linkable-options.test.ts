import { describe, it, expect, vi, beforeEach } from "vitest"

type Where = Record<string, unknown>

const h = vi.hoisted(() => {
  const facilities = [
    { id: "fac-home", name: "Home", status: "active" },
    { id: "fac-assigned", name: "Assigned", status: "active" },
    { id: "fac-unassigned", name: "Unassigned sibling", status: "active" },
    { id: "fac-linked", name: "Already linked sibling", status: "active" },
    { id: "fac-outside", name: "Other health system", status: "active" },
  ]
  const contract = {
    id: "c-1",
    facilityId: "fac-home",
    contractFacilities: [{ facilityId: "fac-linked" }],
  }
  const contractWheres: Where[] = []
  return { facilities, contract, contractWheres, callerAssigned: ["fac-home", "fac-assigned", "fac-outside"] }
})

function idIn(id: string, cond: unknown): boolean {
  return (cond as { in: string[] }).in.includes(id)
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: async ({ where }: { where: Where }) => {
        h.contractWheres.push(where)
        return where.id === h.contract.id ? h.contract : null
      },
    },
    facility: {
      findMany: async ({ where }: { where: { OR: Where[] } }) =>
        h.facilities
          .filter((f) =>
            where.OR.some(
              (branch) =>
                idIn(f.id, branch.id) &&
                (branch.status === undefined || branch.status === f.status),
            ),
          )
          .map(({ id, name }) => ({ id, name })),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({
    facility: { id: "fac-home", healthSystemId: "hs-1" },
    user: { id: "u-1" },
  }),
}))

vi.mock("@/lib/actions/facility-assignment", () => ({
  getCallerFacilityIds: async () => h.callerAssigned,
}))

vi.mock("@/lib/contracts/health-system-facilities", () => ({
  healthSystemFacilityIds: async () =>
    new Set(["fac-home", "fac-assigned", "fac-unassigned", "fac-linked"]),
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { getFacilities } from "@/lib/actions/facilities"

beforeEach(() => {
  h.contractWheres.length = 0
})

describe("getFacilities — multi-facility picker options", () => {
  it("offers only facilities the caller is assigned to inside their health system", async () => {
    const ids = (await getFacilities()).map((f) => f.id).sort()
    expect(ids).toEqual(["fac-assigned", "fac-home"])
  })

  it("keeps facilities already linked to the edited contract visible", async () => {
    const ids = (await getFacilities({ contractId: "c-1" })).map((f) => f.id).sort()
    expect(ids).toEqual(["fac-assigned", "fac-home", "fac-linked"])
    expect(ids).not.toContain("fac-unassigned")
    expect(h.contractWheres[0]).toEqual({
      id: "c-1",
      OR: [
        { facilityId: "fac-home" },
        { contractFacilities: { some: { facilityId: "fac-home" } } },
      ],
    })
  })

  it("adds nothing for a contract the caller does not own", async () => {
    const ids = (await getFacilities({ contractId: "c-other" })).map((f) => f.id).sort()
    expect(ids).toEqual(["fac-assigned", "fac-home"])
  })
})
