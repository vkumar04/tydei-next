import { beforeEach, describe, expect, it, vi } from "vitest"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"

const db = vi.hoisted(() => ({
  contractFindUnique: vi.fn(),
  alertCreate: vi.fn(async (_args: unknown) => ({ id: "alert-1" })),
  alertFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findUnique: db.contractFindUnique },
    alert: { create: db.alertCreate, findMany: db.alertFindMany },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import { getSpendTargets, setSpendTarget } from "@/lib/actions/rebate-optimizer"

beforeEach(() => {
  vi.clearAllMocks()
})

describe("setSpendTarget — tenant isolation", () => {
  it("rejects a contract the caller's facility does not own and writes nothing", async () => {
    db.contractFindUnique.mockResolvedValue(null)
    await expect(
      setSpendTarget({ contractId: "c-foreign", targetSpend: 500_000, targetDate: "2026-12-31" }),
    ).rejects.toThrow(/not found/i)
    expect(db.contractFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: contractOwnershipWhere("c-foreign", "fac-1") }),
    )
    expect(db.alertCreate).not.toHaveBeenCalled()
  })

  it("writes the alert for an owned contract", async () => {
    db.contractFindUnique.mockResolvedValue({ id: "c-owned" })
    await setSpendTarget({ contractId: "c-owned", targetSpend: 500_000, targetDate: "2026-12-31" })
    expect(db.alertCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ contractId: "c-owned", facilityId: "fac-1" }),
      }),
    )
  })
})

describe("getSpendTargets — tenant isolation", () => {
  it("scopes the alert read to contracts owned by the caller's facility", async () => {
    db.alertFindMany.mockResolvedValue([
      {
        id: "a-1",
        metadata: { type: "spend_target", targetSpend: 1000, targetDate: "2026-12-31" },
        contract: { id: "c-owned", name: "Owned", periods: [{ totalSpend: 250 }] },
      },
    ])
    const targets = await getSpendTargets()
    const where = (db.alertFindMany.mock.calls[0]![0] as { where: Record<string, unknown> }).where
    expect(where.facilityId).toBe("fac-1")
    expect(where.contract).toEqual(contractsOwnedByFacility("fac-1"))
    expect(targets).toEqual([
      expect.objectContaining({ contractId: "c-owned", currentSpend: 250, percentComplete: 25 }),
    ])
  })
})
