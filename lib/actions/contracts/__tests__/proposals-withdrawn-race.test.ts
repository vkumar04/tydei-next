import { describe, it, expect, vi, beforeEach } from "vitest"

const state = vi.hoisted(() => ({
  stored: { status: "pending" },
  writes: [] as { model: string; where: unknown; data: Record<string, unknown> }[],
}))

const pendingAtRead = {
  id: "p-1",
  contractId: "c-1",
  vendorId: "v-1",
  status: "pending",
  proposalType: "contract_edit",
  changes: [{ field: "name", proposedValue: "Withdrawn Name" }],
  contract: { id: "c-1", facilityId: "fac-1" },
}

const proposalUpdateMany = vi.hoisted(() =>
  vi.fn(async ({ where, data }: { where: { status: string }; data: Record<string, unknown> }) => {
    if (state.stored.status !== where.status) return { count: 0 }
    state.stored = { status: String(data.status) }
    state.writes.push({ model: "proposal", where, data })
    return { count: 1 }
  }),
)

const contractUpdate = vi.hoisted(() =>
  vi.fn(async ({ where, data }: { where: unknown; data: Record<string, unknown> }) => {
    state.writes.push({ model: "contract", where, data })
    return {}
  }),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contractChangeProposal: {
      findUniqueOrThrow: vi.fn(async () => pendingAtRead),
      updateMany: proposalUpdateMany,
    },
    vendor: { findUnique: vi.fn(async () => null) },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      const before = state.writes.length
      const snapshot = { ...state.stored }
      try {
        return await cb({
          contract: { update: contractUpdate },
          contractChangeProposal: { updateMany: proposalUpdateMany },
        })
      } catch (err) {
        state.writes.length = before
        state.stored = snapshot
        throw err
      }
    }),
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => ({})) }))

const auditMock = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/lib/audit", () => ({ logAudit: auditMock }))

import {
  approveContractChangeProposal,
  counterContractChangeProposal,
  rejectContractChangeProposal,
  requestProposalRevision,
} from "@/lib/actions/contracts/proposals"

beforeEach(() => {
  vi.clearAllMocks()
  state.writes = []
  state.stored = { status: "pending" }
})

const withdrawnAfterRead = () => {
  state.stored = { status: "withdrawn" }
}

describe("a proposal withdrawn between the facility's read and its decision", () => {
  it("approve refuses and leaves the contract untouched", async () => {
    withdrawnAfterRead()
    const res = await approveContractChangeProposal("p-1")
    expect(res).toMatchObject({ ok: false, code: "proposal_not_pending" })
    expect(state.stored.status).toBe("withdrawn")
    expect(contractUpdate).not.toHaveBeenCalled()
    expect(state.writes).toEqual([])
    expect(auditMock).not.toHaveBeenCalled()
  })

  it("approve still applies a proposal that is pending at write time", async () => {
    const res = await approveContractChangeProposal("p-1")
    expect(res).toEqual({ ok: true })
    expect(state.stored.status).toBe("approved")
    expect(contractUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { name: "Withdrawn Name" } }),
    )
  })

  it("reject, revision and counter refuse without overwriting the withdrawal", async () => {
    withdrawnAfterRead()
    expect(await rejectContractChangeProposal("p-1", "no")).toMatchObject({ ok: false })
    expect(await requestProposalRevision("p-1", "more")).toMatchObject({ ok: false })
    expect(
      await counterContractChangeProposal("p-1", "Counter terms long enough"),
    ).toMatchObject({ ok: false })
    expect(state.stored.status).toBe("withdrawn")
    expect(auditMock).not.toHaveBeenCalled()
  })
})
