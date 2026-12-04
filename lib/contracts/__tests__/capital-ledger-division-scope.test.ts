import { describe, expect, it, vi } from "vitest"
import {
  loadCollectedCapitalPaydown,
  loadTieInCapitalTargets,
  splitCollectedRebates,
} from "@/lib/contracts/rebate-capital-filter"

interface FakeContract {
  id: string
  contractType: string
  tieInCapitalContractId: string | null
  vendorId: string
  facilityId: string
  division: string
  totalValue: number
  capitalLineItems: { contractTotal: number; initialSales: number }[]
  payments: { paymentAmount: number }[]
  creditEntries: { creditAmount: number }[]
}

interface FakeRebate {
  id: string
  contractId: string
  rebateEarned: number
  rebateCollected: number
  payPeriodEnd: Date
  collectionDate: Date
}

const capital: FakeContract = {
  id: "c-capital",
  contractType: "capital",
  tieInCapitalContractId: null,
  vendorId: "v-1",
  facilityId: "fac-1",
  division: "div-a",
  totalValue: 1_000,
  capitalLineItems: [{ contractTotal: 1_000, initialSales: 0 }],
  payments: [],
  creditEntries: [],
}

const visibleTieIn: FakeContract = {
  ...capital,
  id: "c-usage-a",
  contractType: "usage",
  tieInCapitalContractId: "c-capital",
  capitalLineItems: [],
}

const hiddenTieIn: FakeContract = {
  ...visibleTieIn,
  id: "c-usage-b",
  division: "div-b",
}

const contracts = [capital, visibleTieIn, hiddenTieIn]

const rebates: FakeRebate[] = [
  {
    id: "r-hidden",
    contractId: "c-usage-b",
    rebateEarned: 800,
    rebateCollected: 800,
    payPeriodEnd: new Date("2026-03-31"),
    collectionDate: new Date("2026-04-15"),
  },
  {
    id: "r-visible",
    contractId: "c-usage-a",
    rebateEarned: 600,
    rebateCollected: 600,
    payPeriodEnd: new Date("2026-06-30"),
    collectionDate: new Date("2026-07-15"),
  },
]

type Where = Record<string, unknown>

const DIVISION_A_SCOPE = { vendorDivisionId: { in: ["div-a"] } }
const DIVISION_B_SCOPE = { vendorDivisionId: { in: ["div-b"] } }

function matches(c: FakeContract, where: Where | undefined): boolean {
  if (!where) return true
  if (where === DIVISION_A_SCOPE) return c.division === "div-a"
  if (where === DIVISION_B_SCOPE) return c.division === "div-b"
  if (Array.isArray(where.AND)) return (where.AND as Where[]).every((w) => matches(c, w))
  if (Array.isArray(where.OR)) return (where.OR as Where[]).some((w) => matches(c, w))
  const id = where.id as { in: string[] } | undefined
  if (id) return id.in.includes(c.id)
  const link = where.tieInCapitalContractId as { in: string[] } | undefined
  if (link) return c.tieInCapitalContractId !== null && link.in.includes(c.tieInCapitalContractId)
  throw new Error(`unexpected where ${JSON.stringify(where)}`)
}

function splitContract(c: FakeContract) {
  return {
    id: c.id,
    contractType: c.contractType,
    tieInCapitalContractId: c.tieInCapitalContractId,
    vendorId: c.vendorId,
    facilityId: c.facilityId,
  }
}

function reader() {
  const rebateFindMany = vi.fn(async ({ where }: { where: { contract: Where } }) =>
    rebates
      .filter((r) => matches(contracts.find((c) => c.id === r.contractId)!, where.contract))
      .map((r) => ({ ...r, contract: splitContract(contracts.find((c) => c.id === r.contractId)!) })),
  )
  const contractFindMany = vi.fn(async ({ where }: { where: Where }) =>
    contracts.filter((c) => matches(c, where)),
  )
  return {
    db: {
      contract: { findMany: contractFindMany },
      rebate: { findMany: rebateFindMany },
    } as unknown as Parameters<typeof loadTieInCapitalTargets>[0],
    rebateFindMany,
  }
}

function visibleRows() {
  return rebates
    .filter((r) => r.contractId === "c-usage-a")
    .map((r) => ({ ...r, contract: splitContract(visibleTieIn) }))
}

describe("capital split ledger scope", () => {
  it("the facility view allocates the capital balance across every linked contract's rebates", async () => {
    const { db } = reader()
    const split = splitCollectedRebates(await loadTieInCapitalTargets(db, visibleRows(), null))
    expect(split.capitalPaydown).toBeCloseTo(200, 6)
    expect(split.cash).toBeCloseTo(400, 6)
  })

  it("a vendor scoped to its divisions never reads another division's rebates and computes the boundary from visible rows", async () => {
    const { db, rebateFindMany } = reader()
    const split = splitCollectedRebates(
      await loadTieInCapitalTargets(db, visibleRows(), DIVISION_A_SCOPE),
    )
    const ledgerWhere = rebateFindMany.mock.calls[0]![0].where.contract as { AND: Where[] }
    expect(ledgerWhere.AND).toContain(DIVISION_A_SCOPE)
    const read = await rebateFindMany.mock.results[0]!.value
    expect(read.map((r: { id: string }) => r.id)).toEqual(["r-visible"])
    expect(split.capitalPaydown).toBeCloseTo(600, 6)
    expect(split.cash).toBe(0)
  })

  it("treats a visible capital-applied row whose capital contract the vendor cannot see as capital paydown", async () => {
    const { db } = reader()
    const rows = rebates
      .filter((r) => r.contractId === "c-usage-b")
      .map((r) => ({ ...r, contract: splitContract(hiddenTieIn) }))
    const split = splitCollectedRebates(await loadTieInCapitalTargets(db, rows, DIVISION_B_SCOPE))
    expect(split.capitalPaydown).toBeCloseTo(800, 6)
  })

  it("caps the balance read the same way the header split does", async () => {
    const { db } = reader()
    expect(await loadCollectedCapitalPaydown(db, visibleRows(), null)).toBeCloseTo(200, 6)
    expect(await loadCollectedCapitalPaydown(db, visibleRows(), DIVISION_A_SCOPE)).toBeCloseTo(600, 6)
  })
})
