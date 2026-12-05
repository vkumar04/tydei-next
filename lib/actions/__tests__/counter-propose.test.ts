import { describe, it, expect, vi, beforeEach } from "vitest"

interface ProposalRow {
  id: string
  contractId: string
  status: string
  reviewNotes: string | null
  reviewedAt: Date | null
  reviewedBy: string | null
  contract: { facilityId: string }
}

let proposalRows: ProposalRow[] = []
let lastUpdate: { where: unknown; data: Record<string, unknown> } | null = null

vi.mock("@/lib/db", () => ({
  prisma: {
    contractChangeProposal: {
      findUniqueOrThrow: vi.fn(
        async ({ where }: { where: { id: string } }) => {
          const row = proposalRows.find((p) => p.id === where.id)
          if (!row) throw new Error("not found")
          return row
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string; contract: { facilityId: string } }
          data: Record<string, unknown>
        }) => {
          lastUpdate = { where, data }
          const idx = proposalRows.findIndex(
            (p) =>
              p.id === where.id &&
              p.status === where.status &&
              p.contract.facilityId === where.contract.facilityId,
          )
          if (idx < 0) return { count: 0 }
          proposalRows[idx] = {
            ...proposalRows[idx],
            ...(data as Partial<ProposalRow>),
          }
          return { count: 1 }
        },
      ),
    },
  },
}))

const requireFacilityMock = vi.fn(async () => ({
  facility: { id: "fac-1", name: "Tydei General" },
  user: { id: "user-facility" },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: () => requireFacilityMock(),
}))

const logAuditMock = vi.fn(async (_args: Record<string, unknown>) => {})
vi.mock("@/lib/audit", () => ({
  logAudit: (args: Record<string, unknown>) => logAuditMock(args),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T>(v: T) => v,
}))

import { counterContractChangeProposal } from "@/lib/actions/contracts/proposals"

function seedProposal(overrides: Partial<ProposalRow> = {}): ProposalRow {
  const row: ProposalRow = {
    id: "prop-1",
    contractId: "c-1",
    status: "pending",
    reviewNotes: null,
    reviewedAt: null,
    reviewedBy: null,
    contract: { facilityId: "fac-1" },
    ...overrides,
  }
  proposalRows.push(row)
  return row
}

beforeEach(() => {
  vi.clearAllMocks()
  proposalRows = []
  lastUpdate = null
})

describe("counterContractChangeProposal", () => {
  it("flips a pending proposal to 'countered' with notes + reviewer", async () => {
    seedProposal()

    await counterContractChangeProposal(
      "prop-1",
      "We propose a 2-year term at 3% rebate instead.",
    )

    expect(lastUpdate?.where).toEqual({
      id: "prop-1",
      status: "pending",
      contract: { facilityId: "fac-1" },
    })
    expect(lastUpdate?.data.status).toBe("countered")
    expect(lastUpdate?.data.reviewNotes).toBe(
      "We propose a 2-year term at 3% rebate instead.",
    )
    expect(lastUpdate?.data.reviewedBy).toBe("user-facility")
    expect(lastUpdate?.data.reviewedAt).toBeInstanceOf(Date)

    expect(proposalRows[0].status).toBe("countered")

    expect(logAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contract_change_proposal.countered",
        entityType: "contract_change_proposal",
        entityId: "prop-1",
      }),
    )
  })

  it("rejects a proposal owned by a different facility", async () => {
    seedProposal({ contract: { facilityId: "fac-other" } })

    await expect(
      counterContractChangeProposal(
        "prop-1",
        "Counter-terms that are long enough",
      ),
    ).rejects.toThrow(/forbidden/i)

    expect(lastUpdate).toBeNull()
  })

  it("rejects a non-pending proposal", async () => {
    seedProposal({ status: "approved" })

    const res = await counterContractChangeProposal(
      "prop-1",
      "Counter-terms that are long enough",
    )
    expect(res).toMatchObject({ ok: false, code: "proposal_not_pending" })

    expect(lastUpdate).toBeNull()
  })

  it("enforces a minimum 10-char note", async () => {
    seedProposal()

    await expect(
      counterContractChangeProposal("prop-1", "too short"),
    ).rejects.toThrow(/min 10/i)

    expect(lastUpdate).toBeNull()
  })
})
