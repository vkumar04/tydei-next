import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const state = vi.hoisted(() => ({
  rows: new Map<string, number>(),
  audit: [] as { action: string; entityId: string; metadata: Record<string, unknown> }[],
  ensure: { created: false, needsConfirmation: null as unknown },
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUniqueOrThrow: async () => ({ id: "c1", vendorId: "v1", additionalVendorIds: [] }),
    },
    contractPricing: {
      count: async () => state.rows.size,
    },
    auditLog: {
      create: async ({ data }: { data: (typeof state.audit)[number] }) => {
        state.audit.push(data)
        return data
      },
    },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        $executeRaw: async () => 0,
        contractPricing: {
          findMany: async () =>
            [...state.rows.keys()].map((k) => ({ id: `id-${k}`, vendorItemNo: k })),
          deleteMany: async (args: { where: { id?: { in: string[] } } }) => {
            const ids = args.where.id?.in
            if (!ids) state.rows.clear()
            else for (const id of ids) state.rows.delete(id.replace(/^id-/, ""))
            return { count: 0 }
          },
          createMany: async (args: { data: { vendorItemNo: string; unitPrice: number }[] }) => {
            for (const r of args.data) state.rows.set(r.vendorItemNo.toUpperCase(), r.unitPrice)
            return { count: args.data.length }
          },
        },
      }),
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "fac-1" }, user: { id: "u1" } }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: async () => {} }))
vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
  contractsOwnedByFacility: () => ({}),
}))
vi.mock("@/lib/categories/resolve", () => ({
  resolveCategoryNamesBulk: async () => new Map<string, string>(),
  isPlaceholderCategory: (s: string) => !s?.trim(),
  upsertConfirmedCategoryMapping: async () => undefined,
}))
vi.mock("@/lib/contracts/populate-carveout-terms", () => ({
  ensureCarveOutTermFromPricing: async () => state.ensure,
  populateCarveOutTermsForContract: async () => ({
    termsFound: 0,
    productsLinked: 0,
    carveOutSkuCount: 0,
  }),
}))
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: async () => undefined,
}))
vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: async () => ({ failures: [] }),
  accrualRecomputeWarnings: () => [],
}))

import { importContractPricing } from "@/lib/actions/pricing-files"

const item = (sku: string, unitPrice = 10) => ({ vendorItemNo: sku, unitPrice })

beforeEach(() => {
  state.rows = new Map([
    ["A", 1],
    ["B", 2],
    ["C", 3],
  ])
  state.audit = []
  state.ensure = { created: false, needsConfirmation: null }
})

describe("importContractPricing audit", () => {
  it("records a replace with the row counts before and after", async () => {
    await importContractPricing({ contractId: "c1", items: [item("X"), item("Y")] })
    expect([...state.rows.keys()]).toEqual(["X", "Y"])
    expect(state.audit).toEqual([
      {
        userId: "u1",
        action: "pricing.contract_pricing_imported",
        entityType: "contract",
        entityId: "c1",
        metadata: {
          mode: "replace",
          rowsSubmitted: 2,
          rowsBefore: 3,
          rowsAfter: 2,
          imported: 2,
          carveOutTermCreated: false,
          carveOutConfirmationOffered: false,
          postProcessed: true,
        },
        ipAddress: null,
      },
    ])
  })

  it("records a merge that updates one SKU, adds one and keeps the rest", async () => {
    await importContractPricing({
      contractId: "c1",
      items: [item("b", 20), item("D", 4)],
      mode: "append",
    })
    expect(Object.fromEntries(state.rows)).toEqual({ A: 1, B: 20, C: 3, D: 4 })
    expect(state.audit[0]?.metadata).toMatchObject({
      mode: "merge",
      rowsSubmitted: 2,
      rowsBefore: 3,
      rowsAfter: 4,
      imported: 2,
    })
  })

  it("records whether a carve-out term was created or only offered", async () => {
    state.ensure = { created: true, needsConfirmation: null }
    await importContractPricing({ contractId: "c1", items: [item("X")] })
    state.ensure = {
      created: false,
      needsConfirmation: {
        reasons: ["uniform_rate"],
        rate: 0.1,
        carveOutSkuCount: 1,
        pricedSkuCount: 1,
        matchingTier: null,
      },
    }
    const result = await importContractPricing({ contractId: "c1", items: [item("X")] })
    expect(state.audit.map((a) => a.metadata)).toMatchObject([
      { carveOutTermCreated: true, carveOutConfirmationOffered: false },
      { carveOutTermCreated: false, carveOutConfirmationOffered: true },
    ])
    expect(result).toMatchObject({
      carveOutTermCreated: false,
      carveOutNeedsConfirmation: { reasons: ["uniform_rate"], rate: 0.1 },
    })
  })

  it("audits a skipped-post-processing chunk as not post-processed", async () => {
    await importContractPricing({
      contractId: "c1",
      items: [item("X")],
      mode: "replace",
      skipPostProcessing: true,
    })
    expect(state.audit[0]?.metadata).toMatchObject({ postProcessed: false, rowsAfter: 1 })
  })
})

describe("pricing import mode on the facility route and tab", () => {
  const root = join(import.meta.dirname, "..", "..", "..")

  it("lets the route merge and keeps replace as the default", () => {
    const src = readFileSync(join(root, "app/api/import-contract-pricing/route.ts"), "utf8")
    expect(src).toContain('mode: z.enum(["replace", "merge"]).default("replace")')
    expect(src).toContain('mode: mode === "merge" ? "append" : "replace"')
    expect(src).not.toContain('{ ...parsed.data, mode: "replace" }')
  })

  it("sends the chosen mode from the Pricing tab and names it on screen", () => {
    const src = readFileSync(join(root, "components/contracts/contract-pricing-tab.tsx"), "utf8")
    expect(src).toContain("{ contractId, items, categoryRemap, mode: importMode }")
    expect(src).toContain("Upload mode: add or update.")
    expect(src).toContain("Upload mode: replace.")
  })
})
