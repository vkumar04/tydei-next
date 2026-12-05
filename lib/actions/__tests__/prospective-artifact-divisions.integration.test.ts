import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"
import {
  DEFAULT_PROFORMA_LINE_ITEMS,
  EMPTY_PURCHASE_SCENARIO,
} from "@/lib/financial-analysis/proforma-pnl"

const caller = vi.hoisted(() => ({
  vendorId: "",
  userId: "",
  divisionIds: undefined as string[] | undefined,
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => caller.divisionIds),
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: caller.vendorId, name: "Stryker" },
    user: { id: caller.userId },
    divisionIds: caller.divisionIds,
  })),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    vendor: { id: caller.vendorId, name: "Stryker" },
    user: { id: caller.userId },
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => ({ tier: "admin", side: "vendor" })),
  getCurrentAccessContext: vi.fn(async () => ({ tier: "admin", side: "vendor" })),
}))

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const STATEMENT: string[][] = [
  ["Steady State Proforma", "", ""],
  ["Revenue - standard billing rate", "$267,441,411", ""],
  ["Revenue contractual adjustment", "(235,348,442)", ""],
  ["Salary and benefits", "(2,987,260)", ""],
  ["Medical supplies and services", "12,316,248", ""],
  ["Management fees", "0", ""],
  ["Case volume", "12000", ""],
]

const VOLUME_ROWS = [
  { "Procedure Group": "Total Knee", Year: "2025", Quarter: "Q1", Volume: "10" },
  { "Procedure Group": "Total Knee", Year: "2025", Quarter: "Q2", Volume: "20" },
]

const PAYLOAD = {
  lineItems: DEFAULT_PROFORMA_LINE_ITEMS,
  purchase: { ...EMPTY_PURCHASE_SCENARIO, productName: "Robot", incrementalCases: 200 },
  payorGroupNames: [],
  quarterEdits: {},
  percentOfMedicare: 120,
  medicareRateOverride: null,
}
const LINE_ITEMS_JSON = DEFAULT_PROFORMA_LINE_ITEMS as unknown as Prisma.InputJsonValue
const PAYLOAD_JSON = PAYLOAD as unknown as Prisma.InputJsonValue

const SUMMARY = {
  verdict: "accretive" as const,
  noiImpact: 1,
  annualDividendImpact: 1,
  netPresentValue: 1,
  paybackYears: null,
}

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let proforma: typeof import("@/lib/actions/proforma-statements")
let payor: typeof import("@/lib/actions/payor-volume")
let proposals: typeof import("@/lib/actions/dividend-proposals")
let dcf: typeof import("@/lib/actions/contract-dcf-links")
let deleteGuard: typeof import("@/lib/divisions/delete-guard")
let prospective: typeof import("@/lib/actions/prospective")

const ids = { vendor: "", otherVendor: "", divA: "", divB: "", facility: "", contract: "" }

function as(divisionIds: string[] | undefined) {
  caller.vendorId = ids.vendor
  caller.userId = divisionIds === undefined ? "user-super" : `user-${divisionIds.join("-") || "none"}`
  caller.divisionIds = divisionIds
}

function isFailure(v: unknown): v is { ok: false; error: string } {
  return typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false
}

d("prospective artifacts are scoped by vendor division (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    ;({ prisma } = await import("@/lib/db"))
    proforma = await import("@/lib/actions/proforma-statements")
    payor = await import("@/lib/actions/payor-volume")
    proposals = await import("@/lib/actions/dividend-proposals")
    dcf = await import("@/lib/actions/contract-dcf-links")
    deleteGuard = await import("@/lib/divisions/delete-guard")
    prospective = await import("@/lib/actions/prospective")

    const vendor = await prisma.vendor.create({ data: { name: "Stryker Test" } })
    const other = await prisma.vendor.create({ data: { name: "Other Vendor" } })
    const divA = await prisma.vendorDivision.create({
      data: { vendorId: vendor.id, name: "Recon", code: "RECON", categories: ["Joint Replacement"] },
    })
    const divB = await prisma.vendorDivision.create({
      data: { vendorId: vendor.id, name: "Spine", code: "SPINE", categories: ["Spine"] },
    })
    const facility = await prisma.facility.create({ data: { name: "Lighthouse Surgical Center" } })
    const contract = await prisma.contract.create({
      data: {
        name: "Undivisioned contract",
        vendorId: vendor.id,
        facilityId: facility.id,
        status: "active",
        effectiveDate: new Date("2026-01-01"),
        expirationDate: new Date("2028-12-31"),
      },
    })
    Object.assign(ids, {
      vendor: vendor.id,
      otherVendor: other.id,
      divA: divA.id,
      divB: divB.id,
      facility: facility.id,
      contract: contract.id,
    })
  }, 240_000)

  afterAll(async () => {
    if (ctx) await teardownTestDb(ctx)
  })

  beforeEach(async () => {
    await prisma.contractDcfLink.deleteMany({})
    await prisma.dividendProposal.deleteMany({})
    await prisma.proformaStatement.deleteMany({})
    await prisma.payorVolumeDataset.deleteMany({})
  })

  describe("migration", () => {
    it("adds a nullable vendorDivisionId with ON DELETE RESTRICT on all three tables", async () => {
      const rows = await prisma.$queryRaw<{ table: string; action: string }[]>`
        SELECT cl.relname::text AS table, con.confdeltype::text AS action
        FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        WHERE con.conname IN (
          'dividend_proposal_vendorDivisionId_fkey',
          'payor_volume_dataset_vendorDivisionId_fkey',
          'proforma_statement_vendorDivisionId_fkey'
        )
        ORDER BY cl.relname`
      expect(rows).toEqual([
        { table: "dividend_proposal", action: "r" },
        { table: "payor_volume_dataset", action: "r" },
        { table: "proforma_statement", action: "r" },
      ])
    })

    it("keeps one vendor-wide row per facility key (NULLS NOT DISTINCT) but one per division as well", async () => {
      const base = {
        vendorId: ids.vendor,
        facilityKey: "adhoc:dup",
        facilityLabel: "Dup",
        fileName: "a.csv",
        lineItems: LINE_ITEMS_JSON,
      }
      await prisma.proformaStatement.create({ data: { ...base, vendorDivisionId: null } })
      await expect(
        prisma.proformaStatement.create({ data: { ...base, vendorDivisionId: null } }),
      ).rejects.toThrow()
      await prisma.proformaStatement.create({ data: { ...base, vendorDivisionId: ids.divA } })
      await prisma.proformaStatement.create({ data: { ...base, vendorDivisionId: ids.divB } })
      await expect(
        prisma.proformaStatement.create({ data: { ...base, vendorDivisionId: ids.divA } }),
      ).rejects.toThrow()

      const pv = { vendorId: ids.vendor, facilityKey: "adhoc:dup", facilityLabel: "Dup", fileName: "v.csv" }
      await prisma.payorVolumeDataset.create({ data: { ...pv, vendorDivisionId: null } })
      await expect(prisma.payorVolumeDataset.create({ data: { ...pv, vendorDivisionId: null } })).rejects.toThrow()
      await prisma.payorVolumeDataset.create({ data: { ...pv, vendorDivisionId: ids.divA } })
    })

    it("refuses to delete a division a row still points at", async () => {
      await prisma.proformaStatement.create({
        data: {
          vendorId: ids.vendor,
          vendorDivisionId: ids.divA,
          facilityKey: "adhoc:fk",
          facilityLabel: "FK",
          fileName: "a.csv",
          lineItems: LINE_ITEMS_JSON,
        },
      })
      await expect(prisma.vendorDivision.delete({ where: { id: ids.divA } })).rejects.toThrow()
      expect(await prisma.vendorDivision.count({ where: { id: ids.divA } })).toBe(1)
    })
  })

  describe("assertDivisionsDeletable", () => {
    it("names the prospective rows that block the delete", async () => {
      as(["placeholder"])
      await prisma.dividendProposal.create({
        data: {
          vendorId: ids.vendor,
          vendorDivisionId: ids.divB,
          name: "Spine robot",
          facilityLabel: "Lighthouse",
          payload: PAYLOAD_JSON,
        },
      })
      await prisma.payorVolumeDataset.create({
        data: {
          vendorId: ids.vendor,
          vendorDivisionId: ids.divB,
          facilityKey: "adhoc:x",
          facilityLabel: "X",
          fileName: "v.csv",
        },
      })
      await expect(deleteGuard.assertDivisionsDeletable(prisma, ids.vendor, [ids.divB])).rejects.toThrow(
        /"Spine" \(1 dividend proposal\(s\), 1 payor volume dataset\(s\)\)/,
      )
      await expect(deleteGuard.assertDivisionsDeletable(prisma, ids.vendor, [ids.divA])).resolves.toBeUndefined()
    })

    it("points at places that exist: the Prospective page, never a reassign action", async () => {
      await prisma.proformaStatement.create({
        data: {
          vendorId: ids.vendor,
          vendorDivisionId: ids.divB,
          facilityKey: "adhoc:guard",
          facilityLabel: "Guard",
          fileName: "g.csv",
          lineItems: LINE_ITEMS_JSON,
        },
      })
      const err = await deleteGuard.assertDivisionsDeletable(prisma, ids.vendor, [ids.divB]).catch((e: Error) => e)
      expect(err).toBeInstanceOf(Error)
      const message = (err as Error).message
      expect(message).toMatch(/on the Prospective page \(Dividend \/ DCF tab\)/)
      expect(message).not.toMatch(/Reassign/)
      expect(message).not.toMatch(/contract page/)
    })
  })

  describe("P&L statements", () => {
    it("a division-A upload is invisible and untouchable for division B, visible to super", async () => {
      as([ids.divA])
      const saved = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", facilityId: ids.facility })
      expect(saved.vendorDivisionId).toBe(ids.divA)

      as([ids.divB])
      expect(await proforma.listProformaStatements()).toEqual([])
      expect(await proforma.deleteProformaStatement(saved.id)).toBeUndefined()
      expect(await prisma.proformaStatement.count({ where: { id: saved.id } })).toBe(1)

      as(undefined)
      expect((await proforma.listProformaStatements()).map((s) => s.id)).toEqual([saved.id])
    })

    it("two divisions each keep their own statement for the same facility; each sees its own", async () => {
      as([ids.divA])
      const a = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", facilityId: ids.facility })
      as([ids.divB])
      const b = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", facilityId: ids.facility })
      expect(a.id).not.toBe(b.id)
      expect(a.facilityKey).toBe(b.facilityKey)
      expect((await proforma.listProformaStatements()).map((s) => s.id)).toEqual([b.id])
      as([ids.divA])
      expect((await proforma.listProformaStatements()).map((s) => s.id)).toEqual([a.id])
    })

    it("super sees every competing row on one facility key, labelled; each division sees its own", async () => {
      const shared = await prisma.proformaStatement.create({
        data: {
          vendorId: ids.vendor,
          facilityKey: `facility:${ids.facility}`,
          facilityId: ids.facility,
          facilityLabel: "Lighthouse Surgical Center",
          fileName: "shared.csv",
          lineItems: LINE_ITEMS_JSON,
        },
      })
      as([ids.divA])
      const a = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", facilityId: ids.facility })
      as([ids.divB])
      const b = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", facilityId: ids.facility })

      as(undefined)
      const all = await proforma.listProformaStatements()
      expect(all.map((s) => s.id)).toEqual([shared.id, b.id, a.id])
      expect(all.map((s) => s.divisionLabel)).toEqual(["All divisions", "Spine", "Recon"])
      expect(await proforma.deleteProformaStatement(a.id)).toBeUndefined()
      expect(await prisma.proformaStatement.count({ where: { id: a.id } })).toBe(0)

      as([ids.divA])
      expect((await proforma.listProformaStatements()).map((s) => s.id)).toEqual([shared.id])
      as([ids.divB])
      const own = await proforma.listProformaStatements()
      expect(own.map((s) => s.id)).toEqual([b.id])
      expect(own[0]?.divisionLabel).toBe("Spine")
    })

    it("a user in several divisions lists every own and shared row, own newest first, and can pick an older one", async () => {
      const shared = await prisma.proformaStatement.create({
        data: {
          vendorId: ids.vendor,
          facilityKey: `facility:${ids.facility}`,
          facilityId: ids.facility,
          facilityLabel: "Lighthouse Surgical Center",
          fileName: "shared.csv",
          lineItems: LINE_ITEMS_JSON,
        },
      })
      as([ids.divA])
      const a = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", facilityId: ids.facility })
      as([ids.divB])
      const b = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", facilityId: ids.facility })

      as([ids.divA, ids.divB])
      const listed = await proforma.listProformaStatements()
      expect(listed.map((s) => s.id)).toEqual([b.id, a.id, shared.id])
      expect(listed.map((s) => [s.divisionLabel, s.canDelete])).toEqual([
        ["Spine", true],
        ["Recon", true],
        ["All divisions", false],
      ])
      expect(await proforma.deleteProformaStatement(a.id)).toBeUndefined()
      expect(await prisma.proformaStatement.count({ where: { id: a.id } })).toBe(0)
    })

    it("canDelete is false on vendor-wide rows for restricted users and true for unrestricted users", async () => {
      as(undefined)
      await proforma.ingestProformaMatrix(STATEMENT, { fileName: "w.csv", adhocName: "Wide ASC" })
      await payor.ingestPayorVolumeRows(VOLUME_ROWS, { fileName: "w.csv", adhocName: "Wide ASC" })
      await prisma.dividendProposal.create({
        data: { vendorId: ids.vendor, name: "Wide", facilityLabel: "W", payload: PAYLOAD_JSON },
      })
      expect((await proforma.listProformaStatements()).map((s) => s.canDelete)).toEqual([true])
      expect((await payor.listPayorVolumeDatasets()).map((s) => s.canDelete)).toEqual([true])
      expect((await proposals.listDividendProposals()).map((s) => s.canDelete)).toEqual([true])

      as([ids.divA])
      expect((await proforma.listProformaStatements()).map((s) => s.canDelete)).toEqual([false])
      expect((await payor.listPayorVolumeDatasets()).map((s) => s.canDelete)).toEqual([false])
      expect((await proposals.listDividendProposals()).map((s) => s.canDelete)).toEqual([false])

      const own = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "A ASC" })
      expect(own.canDelete).toBe(true)
      const ownRow = (await proforma.listProformaStatements()).find((s) => s.id === own.id)
      expect(ownRow?.canDelete).toBe(true)
    })

    it("a re-upload by the same division updates in place", async () => {
      as([ids.divA])
      const first = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "Northside" })
      const second = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a2.csv", adhocName: "northside" })
      expect(second.id).toBe(first.id)
      expect(await prisma.proformaStatement.count()).toBe(1)
    })

    it("concurrent vendor-wide uploads for one key leave exactly one row (advisory lock)", async () => {
      as(undefined)
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          proforma.ingestProformaMatrix(STATEMENT, { fileName: `p${i}.csv`, adhocName: "Race ASC" }),
        ),
      )
      expect(new Set(results.map((r) => r.id)).size).toBe(1)
      expect(await prisma.proformaStatement.count({ where: { facilityKey: "adhoc:race asc" } })).toBe(1)
    })

    it("a legacy vendor-wide row is readable by restricted users and deletable only by unrestricted users", async () => {
      const legacy = await prisma.proformaStatement.create({
        data: {
          vendorId: ids.vendor,
          facilityKey: `facility:${ids.facility}`,
          facilityId: ids.facility,
          facilityLabel: "Lighthouse Surgical Center",
          fileName: "legacy.csv",
          lineItems: LINE_ITEMS_JSON,
        },
      })
      as([ids.divB])
      expect((await proforma.listProformaStatements()).map((s) => s.id)).toEqual([legacy.id])
      const refused = await proforma.deleteProformaStatement(legacy.id)
      expect(isFailure(refused) && refused.error).toMatch(/shared across your whole organization/)
      expect(await prisma.proformaStatement.count({ where: { id: legacy.id } })).toBe(1)

      const own = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", facilityId: ids.facility })
      expect(own.id).not.toBe(legacy.id)
      expect(own.vendorDivisionId).toBe(ids.divB)
      expect((await proforma.listProformaStatements()).map((s) => s.id)).toEqual([own.id])

      as(undefined)
      expect(await proforma.deleteProformaStatement(legacy.id)).toBeUndefined()
      expect(await prisma.proformaStatement.count({ where: { id: legacy.id } })).toBe(0)
    })

    it("an unrestricted upload into a vendor-wide key updates the single shared row", async () => {
      as(undefined)
      const a = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "Shared" })
      const b = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", adhocName: "Shared" })
      expect(a.vendorDivisionId).toBeNull()
      expect(b.id).toBe(a.id)
    })

    it("a restricted user with several divisions must choose, and cannot pick another division", async () => {
      as([ids.divA, ids.divB])
      await expect(
        proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "X" }),
      ).rejects.toThrow(/Choose which of your divisions/)
      as([ids.divA])
      await expect(
        proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "X", vendorDivisionId: ids.divB }),
      ).rejects.toThrow(/not a member/)
      as(undefined)
      const other = await prisma.vendorDivision.create({
        data: { vendorId: ids.otherVendor, name: "Foreign", code: `F${Date.now()}` },
      })
      await expect(
        proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "X", vendorDivisionId: other.id }),
      ).rejects.toThrow(/not found for your vendor/)
      expect(await prisma.proformaStatement.count()).toBe(0)
    })
  })

  describe("payor volume datasets", () => {
    it("are scoped the same way", async () => {
      as([ids.divB])
      const saved = await payor.ingestPayorVolumeRows(VOLUME_ROWS, { fileName: "v.csv", facilityId: ids.facility })
      expect(saved.vendorDivisionId).toBe(ids.divB)
      as([ids.divA])
      expect(await payor.listPayorVolumeDatasets()).toEqual([])
      const row = await prisma.payorVolumeDataset.findFirstOrThrow({})
      expect(await payor.deletePayorVolumeDataset(row.id)).toBeUndefined()
      expect(await prisma.payorVolumeDataset.count()).toBe(1)
      as(undefined)
      expect(await payor.listPayorVolumeDatasets()).toHaveLength(1)
    })

    it("super sees a vendor-wide and a division dataset for the same facility, labelled", async () => {
      as(undefined)
      const shared = await payor.ingestPayorVolumeRows(VOLUME_ROWS, { fileName: "s.csv", facilityId: ids.facility })
      as([ids.divA])
      const a = await payor.ingestPayorVolumeRows(VOLUME_ROWS, { fileName: "a.csv", facilityId: ids.facility })
      as(undefined)
      const all = await payor.listPayorVolumeDatasets()
      expect(all.map((r) => [r.vendorDivisionId, r.divisionLabel])).toEqual([
        [shared.vendorDivisionId, "All divisions"],
        [a.vendorDivisionId, "Recon"],
      ])
    })
  })

  describe("dividend proposals", () => {
    async function proposalAs(divisionIds: string[] | undefined, extra: Record<string, unknown> = {}) {
      as(divisionIds)
      return proposals.saveDividendProposal({
        name: "Robot",
        facilityKey: null,
        facilityLabel: "Lighthouse Surgical Center",
        payload: PAYLOAD,
        summary: SUMMARY,
        ...extra,
      })
    }

    it("a division-A proposal is hidden from division B on list, read, update and delete", async () => {
      const saved = await proposalAs([ids.divA])
      if (isFailure(saved)) throw new Error(saved.error)
      expect(saved.vendorDivisionId).toBe(ids.divA)

      as([ids.divB])
      expect(await proposals.listDividendProposals()).toEqual([])
      expect(await proposals.getDividendProposal(saved.id)).toBeNull()
      const update = await proposalAs([ids.divB], { id: saved.id, name: "Hijack" })
      expect(isFailure(update) && update.error).toBe("Proposal not found")
      as([ids.divB])
      expect(await proposals.deleteDividendProposal(saved.id)).toBeUndefined()
      const row = await prisma.dividendProposal.findUniqueOrThrow({ where: { id: saved.id } })
      expect(row.name).toBe("Robot")

      as(undefined)
      expect((await proposals.listDividendProposals()).map((p) => p.id)).toEqual([saved.id])
    })

    it("a legacy vendor-wide proposal is readable by restricted users and editable only by unrestricted users", async () => {
      const legacy = await prisma.dividendProposal.create({
        data: { vendorId: ids.vendor, name: "Legacy", facilityLabel: "L", payload: PAYLOAD_JSON },
      })
      as([ids.divA])
      expect((await proposals.listDividendProposals()).map((p) => p.id)).toEqual([legacy.id])
      expect(await proposals.getDividendProposal(legacy.id)).not.toBeNull()
      const update = await proposalAs([ids.divA], { id: legacy.id, name: "Mine now" })
      expect(isFailure(update) && update.error).toMatch(/shared across your whole organization/)
      as([ids.divA])
      const del = await proposals.deleteDividendProposal(legacy.id)
      expect(isFailure(del)).toBe(true)

      const ok = await proposalAs(undefined, { id: legacy.id, name: "Renamed" })
      expect(isFailure(ok)).toBe(false)
    })

    it("refuses a proposal in division A built from a division-B dataset", async () => {
      as([ids.divB])
      const statement = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", adhocName: "B ASC" })

      const intoA = await proposalAs(undefined, { vendorDivisionId: ids.divA, proformaStatementId: statement.id })
      expect(isFailure(intoA) && intoA.error).toMatch(/belongs to a different division/)
      const vendorWide = await proposalAs(undefined, { vendorDivisionId: null, proformaStatementId: statement.id })
      expect(isFailure(vendorWide) && vendorWide.error).toMatch(/belongs to a different division/)
      expect(await prisma.dividendProposal.count()).toBe(0)

      const inferred = await proposalAs(undefined, { proformaStatementId: statement.id })
      if (isFailure(inferred)) throw new Error(inferred.error)
      expect(inferred.vendorDivisionId).toBe(ids.divB)
    })

    it("a restricted user cannot cite a dataset of another division at all", async () => {
      as([ids.divB])
      const statement = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "b.csv", adhocName: "B ASC" })
      const res = await proposalAs([ids.divA], { proformaStatementId: statement.id })
      expect(isFailure(res) && res.error).toMatch(/no longer available/)
    })

    it("updating a division-A proposal with a division-B payor dataset is refused", async () => {
      const saved = await proposalAs([ids.divA])
      if (isFailure(saved)) throw new Error(saved.error)
      as([ids.divB])
      const ds = await payor.ingestPayorVolumeRows(VOLUME_ROWS, { fileName: "v.csv", adhocName: "B ASC" })
      const dataset = await prisma.payorVolumeDataset.findFirstOrThrow({ where: { facilityKey: ds.facilityKey } })
      const res = await proposalAs(undefined, { id: saved.id, payorVolumeDatasetId: dataset.id })
      expect(isFailure(res) && res.error).toMatch(/belongs to a different division/)
    })
  })

  describe("dividend proposal copies (Save as new)", () => {
    async function save(divisionIds: string[] | undefined, extra: Record<string, unknown> = {}) {
      as(divisionIds)
      return proposals.saveDividendProposal({
        name: "Robot",
        facilityKey: null,
        facilityLabel: "Lighthouse Surgical Center",
        payload: PAYLOAD,
        summary: SUMMARY,
        ...extra,
      })
    }

    async function divisionProposal(divisionId: string) {
      return prisma.dividendProposal.create({
        data: {
          vendorId: ids.vendor,
          vendorDivisionId: divisionId,
          name: "Division original",
          facilityLabel: "L",
          payload: PAYLOAD_JSON,
        },
      })
    }

    it("a copy with no source datasets inherits the original's division (super)", async () => {
      const original = await divisionProposal(ids.divA)
      const copy = await save(undefined, { name: "Copy", copiedFromProposalId: original.id })
      if (isFailure(copy)) throw new Error(copy.error)
      expect(copy.vendorDivisionId).toBe(ids.divA)
      expect(copy.id).not.toBe(original.id)
    })

    it("a copy can neither become vendor-wide nor move to another division", async () => {
      const original = await divisionProposal(ids.divA)
      const wide = await save(undefined, { copiedFromProposalId: original.id, vendorDivisionId: null })
      expect(isFailure(wide) && wide.error).toMatch(/copy of a division's proposal stays in that division/)
      const moved = await save(undefined, { copiedFromProposalId: original.id, vendorDivisionId: ids.divB })
      expect(isFailure(moved) && moved.error).toMatch(/copy of a division's proposal stays in that division/)
      const multi = await save([ids.divA, ids.divB], { copiedFromProposalId: original.id, vendorDivisionId: ids.divB })
      expect(isFailure(multi) && multi.error).toMatch(/copy of a division's proposal stays in that division/)
      expect(await prisma.dividendProposal.count()).toBe(1)
    })

    it("a multi-division user's copy needs no choice: it takes the original's division", async () => {
      const original = await divisionProposal(ids.divB)
      const copy = await save([ids.divA, ids.divB], { copiedFromProposalId: original.id })
      if (isFailure(copy)) throw new Error(copy.error)
      expect(copy.vendorDivisionId).toBe(ids.divB)
    })

    it("a copy of a proposal the caller cannot see is refused", async () => {
      const original = await divisionProposal(ids.divB)
      const res = await save([ids.divA], { copiedFromProposalId: original.id })
      expect(isFailure(res) && res.error).toMatch(/proposal you are copying is no longer available/)
      expect(await prisma.dividendProposal.count()).toBe(1)
    })

    it("a restricted user may copy a vendor-wide proposal into their own division", async () => {
      const original = await prisma.dividendProposal.create({
        data: { vendorId: ids.vendor, name: "Shared", facilityLabel: "L", payload: PAYLOAD_JSON },
      })
      const copy = await save([ids.divA], { copiedFromProposalId: original.id })
      if (isFailure(copy)) throw new Error(copy.error)
      expect(copy.vendorDivisionId).toBe(ids.divA)
    })

    it("updating a division-A proposal accepts vendor-wide and division-A sources", async () => {
      const original = await divisionProposal(ids.divA)
      as(undefined)
      const wide = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "w.csv", adhocName: "Wide ASC" })
      as([ids.divA])
      const own = await proforma.ingestProformaMatrix(STATEMENT, { fileName: "a.csv", adhocName: "A ASC" })
      const withWide = await save([ids.divA], { id: original.id, proformaStatementId: wide.id })
      expect(isFailure(withWide)).toBe(false)
      const withOwn = await save([ids.divA], { id: original.id, proformaStatementId: own.id })
      expect(isFailure(withOwn)).toBe(false)
    })
  })

  describe("contract DCF links", () => {
    it("a division-B user sees no division-A proposal on an undivisioned contract and cannot link or unlink it", async () => {
      const saved = await (async () => {
        as([ids.divA])
        return proposals.saveDividendProposal({
          name: "Recon DCF",
          facilityKey: null,
          facilityLabel: "Lighthouse",
          payload: PAYLOAD,
          summary: SUMMARY,
        })
      })()
      if (isFailure(saved)) throw new Error(saved.error)

      as([ids.divA])
      expect(await dcf.linkDcfProposalToContract({ contractId: ids.contract, proposalId: saved.id })).toBeUndefined()
      expect((await dcf.getContractDcfBundle(ids.contract)).linked.map((l) => l.id)).toEqual([saved.id])

      as([ids.divB])
      expect((await dcf.getContractDcfBundle(ids.contract)).linked).toEqual([])
      expect(await dcf.unlinkDcfProposalFromContract({ contractId: ids.contract, proposalId: saved.id })).toBeUndefined()
      expect(await prisma.contractDcfLink.count()).toBe(1)
      await prisma.contractDcfLink.deleteMany({})
      const link = await dcf.linkDcfProposalToContract({ contractId: ids.contract, proposalId: saved.id })
      expect(isFailure(link) && link.error).toBe("Proposal not found")
      expect(await prisma.contractDcfLink.count()).toBe(0)

      as(undefined)
      expect(await dcf.linkDcfProposalToContract({ contractId: ids.contract, proposalId: saved.id })).toBeUndefined()
      expect((await dcf.getContractDcfBundle(ids.contract)).linked.map((l) => l.id)).toEqual([saved.id])
    })

    it("a vendor-wide proposal stays visible on the contract for every division", async () => {
      const legacy = await prisma.dividendProposal.create({
        data: { vendorId: ids.vendor, name: "Shared DCF", facilityLabel: "L", payload: PAYLOAD_JSON },
      })
      await prisma.contractDcfLink.create({
        data: { vendorId: ids.vendor, contractId: ids.contract, proposalId: legacy.id },
      })
      as([ids.divB])
      expect((await dcf.getContractDcfBundle(ids.contract)).linked.map((l) => l.id)).toEqual([legacy.id])
    })
  })

  describe("prospective proposals (pending_contract drafts)", () => {
    async function seedProposal(name: string, vendorDivisionId: string | null) {
      return prisma.pendingContract.create({
        data: {
          vendorId: ids.vendor,
          vendorName: "Stryker Test",
          contractName: name,
          status: "draft",
          vendorDivisionId,
          pricingData: { kind: "vendor_proposal", name, facilityIds: [], pricingItems: [], terms: {} },
        },
        select: { id: true },
      })
    }

    beforeEach(async () => {
      await prisma.pendingContract.deleteMany({})
    })

    it("a restricted user with no division sees org-wide proposals read-only and cannot create one", async () => {
      const shared = await seedProposal("Org-wide", null)
      await seedProposal("Recon only", ids.divA)

      as([])
      const rows = await prospective.getVendorProposals()
      expect(rows.map((r) => [r.name, r.editable])).toEqual([["Org-wide", false]])
      expect((await prospective.getVendorProposalDetail(shared.id)).name).toBe("Org-wide")

      const del = await prospective.deleteProposal(shared.id)
      expect(isFailure(del) && del.error).toMatch(/shared across your whole organization/)
      expect(await prisma.pendingContract.count({ where: { id: shared.id } })).toBe(1)

      const created = await prospective.createProposal({
        vendorId: ids.vendor,
        facilityIds: [],
        pricingItems: [],
        terms: { contractLength: 12, startDate: "2026-06-01" },
      })
      expect(isFailure(created) && created.error).toMatch(/not a member of any division/)
      expect(await prisma.pendingContract.count()).toBe(2)
    })

    it("a division member sees its own and org-wide proposals and edits only its own", async () => {
      const shared = await seedProposal("Org-wide", null)
      const recon = await seedProposal("Recon only", ids.divA)
      await seedProposal("Spine only", ids.divB)

      as([ids.divA])
      const rows = await prospective.getVendorProposals()
      expect(rows.map((r) => [r.name, r.editable]).sort()).toEqual([
        ["Org-wide", false],
        ["Recon only", true],
      ])
      expect(isFailure(await prospective.deleteProposal(shared.id))).toBe(true)
      expect(await prospective.deleteProposal(recon.id)).toBeUndefined()
      expect(await prisma.pendingContract.count({ where: { id: recon.id } })).toBe(0)
    })

    it("an unrestricted user sees and edits every proposal", async () => {
      const shared = await seedProposal("Org-wide", null)
      await seedProposal("Recon only", ids.divA)

      as(undefined)
      const rows = await prospective.getVendorProposals()
      expect(rows.every((r) => r.editable)).toBe(true)
      expect(rows).toHaveLength(2)
      expect(await prospective.deleteProposal(shared.id)).toBeUndefined()
    })
  })
})
