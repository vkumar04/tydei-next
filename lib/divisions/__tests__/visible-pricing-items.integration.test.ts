import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { findVisiblePricingFiles } from "@/lib/divisions/visible-pricing-items"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const tag = `it-vpi-${Date.now()}`
let vendorId = ""
let otherVendorId = ""
let facilityId = ""
let ownDivisionId = ""
let foreignDivisionId = ""

const FOREIGN_SKUS = Array.from({ length: 12 }, (_, i) => `AAA-${String(i).padStart(2, "0")}`)
const VISIBLE_SKUS = ["ZZZ-01", "ZZZ-02", "ZZZ-03"]

async function contract(name: string, vendor: string, divisionId: string | null, extra: string[] = []) {
  return prisma.contract.create({
    data: {
      name: `${tag} ${name}`,
      vendorId: vendor,
      facilityId,
      contractType: "usage",
      status: "active",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2027-12-31"),
      vendorDivisionId: divisionId,
      additionalVendorIds: extra,
    },
  })
}

d("findVisiblePricingFiles (real DB)", () => {
  beforeAll(async () => {
    const facility = await prisma.facility.findFirstOrThrow({
      where: { name: "Lighthouse Surgical Center" },
    })
    facilityId = facility.id
    const vendor = await prisma.vendor.create({ data: { name: `${tag} vendor` } })
    vendorId = vendor.id
    const other = await prisma.vendor.create({ data: { name: `${tag} other` } })
    otherVendorId = other.id
    ownDivisionId = (
      await prisma.vendorDivision.create({ data: { vendorId, name: "Own", code: "OWN" } })
    ).id
    foreignDivisionId = (
      await prisma.vendorDivision.create({ data: { vendorId, name: "Foreign", code: "FOR" } })
    ).id

    const foreign = await contract("foreign", vendorId, foreignDivisionId)
    const own = await contract("own", vendorId, ownDivisionId)
    const grouped = await contract("grouped", otherVendorId, null, [vendorId])

    await prisma.contractPricing.createMany({
      data: [
        ...FOREIGN_SKUS.map((sku) => ({ contractId: foreign.id, vendorItemNo: sku, unitPrice: 10 })),
        { contractId: foreign.id, vendorItemNo: "WS-1", unitPrice: 10 },
        { contractId: foreign.id, vendorItemNo: "BOTH-1", unitPrice: 10 },
        { contractId: own.id, vendorItemNo: "both-1", unitPrice: 10 },
        ...VISIBLE_SKUS.map((sku) => ({ contractId: own.id, vendorItemNo: sku, unitPrice: 10 })),
        { contractId: grouped.id, vendorItemNo: "GRP-1", unitPrice: 10 },
      ],
    })

    const files = [
      ...FOREIGN_SKUS.map((sku) => ({ sku, desc: `A ${sku}` })),
      { sku: " ws-1 ", desc: "B whitespace variant" },
      { sku: "W S-1", desc: "B inner whitespace variant" },
      { sku: "\u00a0WS\u2003-1\u00a0", desc: "B non-breaking space variant" },
      { sku: "BOTH_1", desc: "C separator differs" },
      { sku: "BOTH-1", desc: "C both divisions" },
      ...VISIBLE_SKUS.map((sku) => ({ sku: sku.toLowerCase(), desc: `Z ${sku}` })),
      { sku: "GRP-1", desc: "Z grouped" },
      { sku: "UNPRICED-1", desc: "Z uncontracted" },
    ]
    await prisma.pricingFile.createMany({
      data: files.map((f) => ({
        vendorId,
        facilityId,
        vendorItemNo: f.sku,
        productDescription: `${tag} ${f.desc}`,
        effectiveDate: new Date("2026-01-01"),
      })),
    })
  })

  afterAll(async () => {
    if (!vendorId) return
    await prisma.pricingFile.deleteMany({ where: { vendorId } })
    await prisma.contract.deleteMany({ where: { name: { startsWith: tag } } })
    await prisma.vendorDivision.deleteMany({ where: { vendorId } })
    await prisma.vendor.deleteMany({ where: { id: { in: [vendorId, otherVendorId] } } })
  })

  const descs = (rows: { productDescription: string }[]) =>
    rows.map((r) => r.productDescription.slice(tag.length + 1))

  it("fills the page with visible rows even when they sort after every hidden row", async () => {
    const rows = await findVisiblePricingFiles({
      vendorId,
      divisionIds: [ownDivisionId],
      facilityId,
      limit: 5,
    })
    expect(descs(rows)).toEqual([
      "C both divisions",
      "C separator differs",
      "Z ZZZ-01",
      "Z ZZZ-02",
      "Z ZZZ-03",
    ])
  })

  it("hides whitespace and case variants of a SKU priced only on another division's contract", async () => {
    const rows = await findVisiblePricingFiles({
      vendorId,
      divisionIds: [ownDivisionId],
      facilityId,
      limit: 100,
    })
    const visible = descs(rows)
    expect(visible).not.toContain("B whitespace variant")
    expect(visible).not.toContain("B inner whitespace variant")
    expect(visible).not.toContain("B non-breaking space variant")
    expect(visible.some((v) => v.startsWith("A "))).toBe(false)
    expect(visible).toEqual(
      expect.arrayContaining(["Z grouped", "Z uncontracted", "C both divisions"]),
    )
  })

  it("a caller with no divisions sees only uncontracted, shared and grouped rows", async () => {
    const rows = await findVisiblePricingFiles({ vendorId, divisionIds: [], facilityId, limit: 100 })
    expect(descs(rows)).toEqual(["C separator differs", "Z grouped", "Z uncontracted"])
  })

  it("applies the search before the limit", async () => {
    const rows = await findVisiblePricingFiles({
      vendorId,
      divisionIds: [ownDivisionId],
      facilityId,
      query: "zzz",
      limit: 2,
    })
    expect(descs(rows)).toEqual(["Z ZZZ-01", "Z ZZZ-02"])
  })

  it("treats LIKE wildcards in the search as literals", async () => {
    const rows = await findVisiblePricingFiles({
      vendorId,
      divisionIds: [ownDivisionId],
      facilityId,
      query: "%",
      limit: 100,
    })
    expect(rows).toEqual([])
  })

  it("unrestricted callers get every row up to the limit", async () => {
    const rows = await findVisiblePricingFiles({ vendorId, divisionIds: undefined, facilityId, limit: 3 })
    expect(descs(rows)).toEqual(["A AAA-00", "A AAA-01", "A AAA-02"])
  })
})
