import { describe, it, expect, vi, beforeEach } from "vitest"

type Cog = {
  facilityId: string
  vendorId: string
  contractId: string | null
  matchStatus: string
  transactionDate: Date
  extendedPrice: number
}

type ContractRow = {
  id: string
  name: string
  vendorId: string
  facilityId: string | null
  contractFacilities: { facilityId: string }[]
}

type MemberRow = {
  id: string
  contractId: string | null
  vendorId: string | null
  weightPercent: number
  minimumSpend: number | null
  rebateContribution: number | null
  createdAt: Date
}

type BundleRow = {
  id: string
  primaryContractId: string
  complianceMode: "all_or_nothing" | "proportional" | "cross_vendor"
  baseRate: number | null
  bonusRate: number | null
  acceleratorMultiplier: number | null
  bonusMultiplier: number | null
  facilityBonusRate: number | null
  effectiveStart: Date | null
  effectiveEnd: Date | null
  members: MemberRow[]
}

const vendors = [
  { id: "v-str", name: "Stryker" },
  { id: "v-art", name: "Arthrex" },
]

let contracts: ContractRow[] = []
let bundles: BundleRow[] = []
let cog: Cog[] = []
const aggregateWheres: unknown[] = []
const txCalls: string[] = []
const callerFacility = "fac-1"

function ownedBy(c: ContractRow | undefined, facilityId: string): boolean {
  if (!c) return false
  return c.facilityId === facilityId || c.contractFacilities.some((f) => f.facilityId === facilityId)
}

function facilityFromOwnership(where: unknown): string {
  const json = JSON.stringify(where)
  const m = /"facilityId":"([^"]+)"/.exec(json)
  return m ? m[1]! : ""
}

type CogWhere = {
  contractId?: string | { not: null } | { in: string[] }
  vendorId?: string
  matchStatus?: { in: string[] }
  facilityId?: string | { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

function matches(r: Cog, w: CogWhere): boolean {
  if (typeof w.contractId === "string" && r.contractId !== w.contractId) return false
  if (w.contractId && typeof w.contractId === "object" && r.contractId === null) return false
  if (
    w.contractId &&
    typeof w.contractId === "object" &&
    "in" in w.contractId &&
    !w.contractId.in.includes(r.contractId ?? "")
  )
    return false
  if (w.vendorId && r.vendorId !== w.vendorId) return false
  if (w.matchStatus && !w.matchStatus.in.includes(r.matchStatus)) return false
  if (typeof w.facilityId === "string" && r.facilityId !== w.facilityId) return false
  if (w.facilityId && typeof w.facilityId === "object" && !w.facilityId.in.includes(r.facilityId)) return false
  if (w.transactionDate?.gte && r.transactionDate < w.transactionDate.gte) return false
  if (w.transactionDate?.lte && r.transactionDate > w.transactionDate.lte) return false
  return true
}

function fullBundle(b: BundleRow) {
  const primary = contracts.find((c) => c.id === b.primaryContractId)!
  return {
    ...b,
    primaryContract: {
      ...primary,
      vendor: vendors.find((v) => v.id === primary.vendorId)!,
    },
    members: [...b.members]
      .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
      .map((m) => {
        const c = contracts.find((x) => x.id === m.contractId)
        return {
          ...m,
          bundleId: b.id,
          contract: c
            ? { ...c, vendor: vendors.find((v) => v.id === c.vendorId)! }
            : null,
        }
      }),
  }
}

function makeDb() {
  return {
    tieInBundle: {
      findFirst: vi.fn(async ({ where }: { where: { id?: string; primaryContractId?: string; primaryContract?: unknown } }) => {
        const fac = facilityFromOwnership(where.primaryContract)
        const b = bundles.find(
          (x) =>
            (where.id === undefined || x.id === where.id) &&
            (where.primaryContractId === undefined || x.primaryContractId === where.primaryContractId),
        )
        if (!b) return null
        if (!ownedBy(contracts.find((c) => c.id === b.primaryContractId), fac)) return null
        return fullBundle(b)
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const b = bundles.find((x) => x.id === where.id)
        return b ? fullBundle(b) : null
      }),
      updateMany: vi.fn(async () => {
        txCalls.push("tieInBundle.updateMany")
        return { count: 1 }
      }),
      deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => {
        txCalls.push("tieInBundle.deleteMany")
        bundles = bundles.filter((b) => b.id !== where.id)
        return { count: 1 }
      }),
      create: vi.fn(async () => ({ id: "new-bundle" })),
    },
    tieInBundleMember: {
      deleteMany: vi.fn(async () => {
        txCalls.push("tieInBundleMember.deleteMany")
        return { count: 1 }
      }),
      createMany: vi.fn(async ({ data }: { data: unknown[] }) => {
        txCalls.push(`tieInBundleMember.createMany:${data.length}`)
        return { count: data.length }
      }),
    },
    vendor: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        vendors.filter((v) => where.id.in.includes(v.id)),
      ),
      count: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        vendors.filter((v) => where.id.in.includes(v.id)).length,
      ),
    },
    contract: {
      findMany: vi.fn(
        async ({ where }: { where: { id?: { in: string[] }; AND?: unknown[] } }) => {
          const fac = facilityFromOwnership(where)
          const vendorIds = new Set<string>(
            JSON.stringify(where.AND?.[1] ?? {}).match(/v-[a-z]+/g) ?? [],
          )
          return contracts
            .filter(
              (c) =>
                ownedBy(c, fac) &&
                (where.id ? where.id.in.includes(c.id) : vendorIds.has(c.vendorId)),
            )
            .map((c) => ({ id: c.id, vendorId: c.vendorId, additionalVendorIds: [] }))
        },
      ),
    },
    cOGRecord: {
      aggregate: vi.fn(async ({ where }: { where: CogWhere }) => {
        aggregateWheres.push(where)
        const sum = cog.filter((r) => matches(r, where)).reduce((s, r) => s + r.extendedPrice, 0)
        return { _sum: { extendedPrice: sum } }
      }),
    },
  }
}

const db = makeDb()
const prismaMock = {
  ...db,
  $transaction: vi.fn(async (fn: (tx: typeof db) => Promise<unknown>) => {
    txCalls.push("$transaction")
    return fn(db)
  }),
}

vi.mock("@/lib/db", () => ({ prisma: prismaMock }))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: callerFacility }, user: { id: "u-1" } })),
}))

const { getContractTieInBundle } = await import("@/lib/actions/contracts/tie-in")
const { getBundle, createBundle, updateBundle, deleteBundle } = await import(
  "@/lib/actions/bundles"
)

const d = (s: string) => new Date(`${s}T00:00:00Z`)

beforeEach(() => {
  aggregateWheres.length = 0
  txCalls.length = 0
  contracts = [
    { id: "c-flex", name: "Stryker Flex", vendorId: "v-str", facilityId: "fac-1", contractFacilities: [{ facilityId: "fac-2" }] },
    { id: "c-mako", name: "MAKO", vendorId: "v-str", facilityId: "fac-1", contractFacilities: [] },
    { id: "c-art", name: "Arthrex Preferred", vendorId: "v-art", facilityId: "fac-1", contractFacilities: [] },
    { id: "c-foreign", name: "Other facility", vendorId: "v-art", facilityId: "fac-9", contractFacilities: [] },
  ]
  bundles = [
    {
      id: "b-aon",
      primaryContractId: "c-flex",
      complianceMode: "all_or_nothing",
      baseRate: 2,
      bonusRate: 1,
      acceleratorMultiplier: 1.5,
      bonusMultiplier: null,
      facilityBonusRate: null,
      effectiveStart: d("2026-01-01"),
      effectiveEnd: d("2026-12-31"),
      members: [
        { id: "m1", contractId: "c-flex", vendorId: null, weightPercent: 0, minimumSpend: 1000, rebateContribution: null, createdAt: d("2026-01-01") },
        { id: "m2", contractId: "c-mako", vendorId: null, weightPercent: 0, minimumSpend: 500, rebateContribution: null, createdAt: d("2026-01-02") },
      ],
    },
    {
      id: "b-prop",
      primaryContractId: "c-mako",
      complianceMode: "proportional",
      baseRate: 3,
      bonusRate: null,
      acceleratorMultiplier: null,
      bonusMultiplier: null,
      facilityBonusRate: null,
      effectiveStart: null,
      effectiveEnd: null,
      members: [
        { id: "m3", contractId: "c-mako", vendorId: null, weightPercent: 60, minimumSpend: 2000, rebateContribution: null, createdAt: d("2026-01-01") },
        { id: "m4", contractId: "c-art", vendorId: null, weightPercent: 40, minimumSpend: 100, rebateContribution: null, createdAt: d("2026-01-02") },
      ],
    },
    {
      id: "b-cv",
      primaryContractId: "c-art",
      complianceMode: "cross_vendor",
      baseRate: 0,
      bonusRate: null,
      acceleratorMultiplier: null,
      bonusMultiplier: null,
      facilityBonusRate: 1,
      effectiveStart: null,
      effectiveEnd: null,
      members: [
        { id: "m5", contractId: null, vendorId: "v-str", weightPercent: 0, minimumSpend: 100, rebateContribution: 2, createdAt: d("2026-01-01") },
        { id: "m6", contractId: null, vendorId: "v-art", weightPercent: 0, minimumSpend: 100, rebateContribution: 1, createdAt: d("2026-01-02") },
      ],
    },
  ]
  cog = [
    { facilityId: "fac-1", vendorId: "v-str", contractId: "c-flex", matchStatus: "on_contract", transactionDate: d("2026-03-01"), extendedPrice: 800 },
    { facilityId: "fac-2", vendorId: "v-str", contractId: "c-flex", matchStatus: "price_variance", transactionDate: d("2026-04-01"), extendedPrice: 400 },
    { facilityId: "fac-1", vendorId: "v-str", contractId: null, matchStatus: "off_contract", transactionDate: d("2026-04-01"), extendedPrice: 9000 },
    { facilityId: "fac-1", vendorId: "v-str", contractId: "c-mako", matchStatus: "on_contract", transactionDate: d("2026-05-01"), extendedPrice: 700 },
    { facilityId: "fac-1", vendorId: "v-str", contractId: "c-flex", matchStatus: "on_contract", transactionDate: d("2025-05-01"), extendedPrice: 5000 },
    { facilityId: "fac-1", vendorId: "v-art", contractId: "c-art", matchStatus: "on_contract", transactionDate: d("2026-05-01"), extendedPrice: 300 },
    { facilityId: "fac-1", vendorId: "v-art", contractId: "c-foreign", matchStatus: "on_contract", transactionDate: d("2026-05-01"), extendedPrice: 999 },
    { facilityId: "fac-1", vendorId: "v-art", contractId: null, matchStatus: "off_contract", transactionDate: d("2026-05-01"), extendedPrice: 7000 },
  ]
})

describe("contract Tie-In Bundle card vs bundle page", () => {
  it.each([
    ["c-flex", "b-aon"],
    ["c-mako", "b-prop"],
    ["c-art", "b-cv"],
  ])("card for %s reports the same status as the bundle page for %s", async (contractId, bundleId) => {
    const card = await getContractTieInBundle(contractId)
    const page = await getBundle(bundleId)
    expect(card.bundle).not.toBeNull()
    expect(page).not.toBeNull()
    expect(card.bundle!.status).toEqual(page!.status)
  })

  it("measures member spend as matched, contract-wide spend inside the bundle window", async () => {
    const card = await getContractTieInBundle("c-flex")
    const flex = card.bundle!.status.members.find((m) => m.contractId === "c-flex")!
    expect(flex.currentSpend).toBe(1200)
    expect(card.bundle!.status.summary.complianceStatus).toBe("compliant")
    expect(card.bundle!.status.summary.rebateEarned).toBeCloseTo((1200 + 700) * 0.03)
    expect(card.bundle!.status.allOrNothing?.bonusLevel).toBe("bonus")
    expect(aggregateWheres[0]).toMatchObject({
      contractId: "c-flex",
      matchStatus: { in: ["on_contract", "price_variance"] },
      facilityId: { in: ["fac-1", "fac-2"] },
    })
  })

  it("names cross-vendor members by vendor and counts only spend matched to the caller's own contracts", async () => {
    const card = await getContractTieInBundle("c-art")
    const members = card.bundle!.status.members
    expect(members.map((m) => m.label)).toEqual(["Stryker", "Arthrex"])
    expect(members.map((m) => m.currentSpend)).toEqual([800 + 5000 + 700, 300])
  })

  it("counts a vendor without a contract on all its purchases at the caller's facility only", async () => {
    vendors.push({ id: "v-zim", name: "Zimmer" })
    bundles[0]!.complianceMode = "cross_vendor"
    bundles[0]!.members = [{ ...bundles[2]!.members[0]!, id: "m7", vendorId: "v-zim" }]
    const zimmer = { vendorId: "v-zim", contractId: null, matchStatus: "off_contract" }
    cog.push(
      { ...zimmer, facilityId: "fac-1", transactionDate: d("2026-02-01"), extendedPrice: 600 },
      { ...zimmer, facilityId: "fac-1", transactionDate: d("2025-02-01"), extendedPrice: 50 },
      { ...zimmer, facilityId: "fac-2", transactionDate: d("2026-02-01"), extendedPrice: 4000 },
    )
    const card = await getContractTieInBundle("c-flex")
    vendors.pop()
    expect(card.bundle!.status.members[0]).toMatchObject({
      label: "Zimmer",
      currentSpend: 600,
      countsAllPurchases: true,
      compliant: true,
    })
  })

  it("hides a bundle whose primary contract belongs to another facility", async () => {
    bundles[0]!.primaryContractId = "c-foreign"
    const card = await getContractTieInBundle("c-foreign")
    expect(card.bundle).toBeNull()
  })
})

describe("bundle actions return typed results", () => {
  it("refuses duplicate contracts and bad proportional weights without throwing", async () => {
    const dup = await createBundle({
      primaryContractId: "c-flex",
      complianceMode: "all_or_nothing",
      members: [
        { contractId: "c-mako", weightPercent: 0 },
        { contractId: "c-mako", weightPercent: 0 },
      ],
    })
    expect(dup).toEqual({ ok: false, error: "Each contract can appear only once in a bundle." })

    const weights = await updateBundle({
      bundleId: "b-prop",
      members: [
        { contractId: "c-mako", weightPercent: 50 },
        { contractId: "c-art", weightPercent: 20 },
      ],
    })
    expect(weights.ok).toBe(false)
    expect(txCalls).not.toContain("$transaction")
  })

  it("refuses a member contract owned by another facility", async () => {
    const r = await updateBundle({
      bundleId: "b-aon",
      members: [{ contractId: "c-foreign", weightPercent: 0 }],
    })
    expect(r).toEqual({ ok: false, error: "One or more contracts are not owned by this facility" })
  })

  it("replaces members inside one transaction", async () => {
    const r = await updateBundle({
      bundleId: "b-prop",
      members: [
        { contractId: "c-mako", weightPercent: 70, minimumSpend: 1000 },
        { contractId: "c-art", weightPercent: 30, minimumSpend: 500 },
      ],
    })
    expect(r).toEqual({ ok: true, data: null })
    expect(txCalls).toEqual([
      "$transaction",
      "tieInBundle.updateMany",
      "tieInBundleMember.deleteMany",
      "tieInBundleMember.createMany:2",
    ])
  })

  it("deletes inside a transaction and reports a bundle it cannot see", async () => {
    expect(await deleteBundle("b-aon")).toEqual({ ok: true, data: null })
    expect(txCalls).toEqual([
      "$transaction",
      "tieInBundleMember.deleteMany",
      "tieInBundle.deleteMany",
    ])
    expect(await deleteBundle("b-missing")).toEqual({ ok: false, error: "Bundle not found" })
  })
})
