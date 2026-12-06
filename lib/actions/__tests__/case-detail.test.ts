import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractRow = {
  id: string
  facilityId: string
  payorName: string
  payorType: string
  contractNumber: string
  status: string
  effectiveDate: Date
  expirationDate: Date
  cptRates: Array<{ cptCode: string; rate: number }>
}

const SURGERY = new Date("2025-06-15")

const state = vi.hoisted(() => ({
  cases: [] as Array<Record<string, unknown>>,
  contracts: [] as ContractRow[],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findFirst: async ({ where }: { where: { id: string; facilityId: string } }) =>
        state.cases.find((c) => c.id === where.id && c.facilityId === where.facilityId) ?? null,
    },
    payorContract: {
      findMany: async ({
        where,
      }: {
        where: { facilityId: string; status: { in: string[] } }
      }) =>
        state.contracts.filter(
          (c) => c.facilityId === where.facilityId && where.status.in.includes(c.status),
        ),
      findFirst: async ({ where }: { where: { id: string; facilityId: string } }) =>
        state.contracts.find((c) => c.id === where.id && c.facilityId === where.facilityId) ??
        null,
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))

import { getCase } from "@/lib/actions/cases"

function contract(id: string, patch: Partial<ContractRow> = {}): ContractRow {
  return {
    id,
    facilityId: "fac-1",
    payorName: `Payor ${id}`,
    payorType: "commercial",
    contractNumber: `N-${id}`,
    status: "active",
    effectiveDate: new Date("2025-01-01"),
    expirationDate: new Date("2025-12-31"),
    cptRates: [{ cptCode: "27447", rate: 9000 }],
    ...patch,
  }
}

function caseRow(id: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    caseNumber: `C-${id}`,
    facilityId: "fac-1",
    surgeonName: "Dr. A",
    dateOfSurgery: SURGERY,
    primaryCptCode: "27447",
    timeInOr: null,
    timeOutOr: null,
    payorClass: "Aetna PPO",
    payorContractId: null,
    payorLinkSource: null,
    totalSpend: 1000,
    totalReimbursement: 0,
    complianceStatus: "compliant",
    procedures: [{ id: `p-${id}`, cptCode: "27447", procedureDescription: "TKA" }],
    supplies: [],
    ...patch,
  }
}

beforeEach(() => {
  state.contracts = [
    contract("pc-a"),
    contract("pc-b", { cptRates: [{ cptCode: "27447", rate: 7000 }] }),
    contract("pc-out-of-term", {
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
    }),
    contract("pc-draft", { status: "draft" }),
    contract("pc-other", { facilityId: "fac-2" }),
  ]
  state.cases = [
    caseRow("unlinked"),
    caseRow("linked", { payorContractId: "pc-b", payorLinkSource: "manual" }),
    caseRow("stale-link", { payorContractId: "pc-out-of-term", payorLinkSource: "import" }),
    caseRow("stored", { totalReimbursement: 3000 }),
    caseRow("foreign", { facilityId: "fac-2" }),
  ]
})

describe("getCase", () => {
  it("returns null for a case of another facility, so the page answers notFound", async () => {
    expect(await getCase("foreign")).toBeNull()
    expect(await getCase("missing")).toBeNull()
  })

  it("prices an unlinked case from the pool, with its basis and winning contract", async () => {
    const d = (await getCase("unlinked"))!
    expect(d.totalReimbursement).toBe(9000)
    expect(d.reimbursementBasis).toBe("pooled")
    expect(d.reimbursementContractName).toBe("Payor pc-a")
    expect(d.margin).toBe(8000)
    expect(d.payorLink).toEqual({
      payorContractId: null,
      source: null,
      contract: null,
      honored: false,
      inTerm: false,
    })
  })

  it("prices a linked case from its contract alone and reports the link", async () => {
    const d = (await getCase("linked"))!
    expect(d.totalReimbursement).toBe(7000)
    expect(d.reimbursementBasis).toBe("linked")
    expect(d.payorLink.source).toBe("manual")
    expect(d.payorLink.contract?.id).toBe("pc-b")
    expect(d.payorLink.honored).toBe(true)
    expect(d.payorLink.inTerm).toBe(true)
  })

  it("an honored link whose term misses the surgery date prices $0, never the pool", async () => {
    const d = (await getCase("stale-link"))!
    expect(d.payorLink.contract?.id).toBe("pc-out-of-term")
    expect(d.payorLink.honored).toBe(true)
    expect(d.payorLink.inTerm).toBe(false)
    expect(d.totalReimbursement).toBe(0)
    expect(d.reimbursementBasis).toBe("none")
  })

  it("a link to a contract that is not rate-eligible is ignored and the case prices from the pool", async () => {
    state.cases.push(caseRow("draft-link", { payorContractId: "pc-draft", payorLinkSource: "import" }))
    const d = (await getCase("draft-link"))!
    expect(d.payorLink.contract?.id).toBe("pc-draft")
    expect(d.payorLink.honored).toBe(false)
    expect(d.reimbursementBasis).toBe("pooled")
    expect(d.totalReimbursement).toBe(9000)
  })

  it("a stored reimbursement wins", async () => {
    const d = (await getCase("stored"))!
    expect(d.totalReimbursement).toBe(3000)
    expect(d.reimbursementBasis).toBe("stored")
  })

  it("offers only the facility's rate-eligible contracts whose term covers the surgery date", async () => {
    const d = (await getCase("unlinked"))!
    expect(d.payorContractOptions.map((o) => o.id).sort()).toEqual(["pc-a", "pc-b"])
  })
})
