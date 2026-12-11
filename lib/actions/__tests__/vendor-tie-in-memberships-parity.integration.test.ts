import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const caller = vi.hoisted(() => ({ vendor: { id: "", name: "" } }))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    user: { id: "test-user" },
    vendor: caller.vendor,
    divisionIds: undefined,
  })),
}))
vi.mock("@/lib/actions/analytics/_telemetry", () => ({
  withTelemetry: (_name: string, _ctx: unknown, fn: () => unknown) => fn(),
}))

import { prisma } from "@/lib/db"
import { computeBundleStatus } from "@/lib/contracts/bundle-compute"
import { getVendorTieInBundleMemberships } from "@/lib/actions/analytics/vendor-tie-in-memberships"

const d = process.env.RUN_INTEGRATION === "1" ? describe : describe.skip

const MARKER = `tieparity-${Date.now()}`
const day = (s: string) => new Date(`${s}T00:00:00Z`)
const vendors: Record<"primary" | "contracted" | "uncontracted" | "grouped" | "outsider", string> = {
  primary: "",
  contracted: "",
  uncontracted: "",
  grouped: "",
  outsider: "",
}
let owner = ""
let shared = ""
let bundleId = ""

async function cog(vendorId: string, facilityId: string, amount: number, on: string, contractId?: string) {
  await prisma.cOGRecord.create({
    data: {
      facilityId,
      vendorId,
      contractId: contractId ?? null,
      matchStatus: contractId ? "on_contract" : "pending",
      inventoryNumber: MARKER,
      inventoryDescription: MARKER,
      unitCost: amount,
      extendedPrice: amount,
      quantity: 1,
      transactionDate: day(on),
    },
  })
}

async function membershipsFor(key: keyof typeof vendors) {
  caller.vendor = { id: vendors[key], name: `${MARKER}-${key}` }
  const result = await getVendorTieInBundleMemberships()
  if (!result.ok) throw new Error(result.error)
  return result.data
}

d("a vendor's bundle membership shows the owning facility's figure for that vendor", () => {
  beforeAll(async () => {
    const facility = async (suffix: string) =>
      (
        await prisma.facility.create({
          data: { name: `${MARKER}-${suffix}`, type: "hospital" },
          select: { id: true },
        })
      ).id
    owner = await facility("owner")
    shared = await facility("shared")
    for (const key of Object.keys(vendors) as (keyof typeof vendors)[]) {
      vendors[key] = (
        await prisma.vendor.create({ data: { name: `${MARKER}-${key}` }, select: { id: true } })
      ).id
    }
    const contract = async (vendorId: string, additionalVendorIds: string[] = []) =>
      (
        await prisma.contract.create({
          data: {
            name: MARKER,
            contractType: "usage",
            facilityId: owner,
            vendorId,
            additionalVendorIds,
            status: "active",
            effectiveDate: day("2026-01-01"),
            expirationDate: day("2026-12-31"),
            contractFacilities: { create: [{ facilityId: shared }] },
          },
          select: { id: true },
        })
      ).id
    const primaryContractId = await contract(vendors.primary, [vendors.grouped])
    const contractedId = await contract(vendors.contracted)
    await cog(vendors.contracted, owner, 100, "2026-03-01", contractedId)
    await cog(vendors.contracted, shared, 40, "2026-03-01", contractedId)
    await cog(vendors.contracted, owner, 7, "2026-03-01")
    await cog(vendors.contracted, owner, 9, "2025-03-01", contractedId)
    await cog(vendors.grouped, owner, 130, "2026-03-01", primaryContractId)
    await cog(vendors.uncontracted, owner, 60, "2026-03-01")
    await cog(vendors.uncontracted, shared, 500, "2026-03-01")
    bundleId = (
      await prisma.tieInBundle.create({
        data: {
          primaryContractId,
          complianceMode: "cross_vendor",
          facilityBonusRate: 1,
          effectiveStart: day("2026-01-01"),
          effectiveEnd: day("2026-12-31"),
          members: {
            create: [vendors.contracted, vendors.uncontracted, vendors.grouped].map((vendorId) => ({
              vendorId,
              weightPercent: 0,
              minimumSpend: 120,
              rebateContribution: 2,
            })),
          },
        },
        select: { id: true },
      })
    ).id
  }, 60_000)

  afterAll(async () => {
    await prisma.tieInBundle.deleteMany({ where: { id: bundleId } })
    await prisma.cOGRecord.deleteMany({ where: { inventoryNumber: MARKER } })
    await prisma.contract.deleteMany({ where: { name: MARKER } })
    await prisma.vendor.deleteMany({ where: { name: { startsWith: MARKER } } })
    await prisma.facility.deleteMany({ where: { name: { startsWith: MARKER } } })
  })

  it.each([
    ["contracted", 140, true, false],
    ["uncontracted", 60, false, true],
  ] as const)("%s vendor", async (key, spend, compliant, countsAllPurchases) => {
    const status = await computeBundleStatus(prisma, bundleId, owner)
    const facilitySide = status?.members.find((m) => m.vendorId === vendors[key])
    expect(facilitySide).toMatchObject({ currentSpend: spend, compliant, countsAllPurchases })

    const rows = await membershipsFor(key)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: bundleId,
      membersTotal: 3,
      countsAllPurchases,
      self: { currentSpend: spend, compliant },
    })
  })

  it("leaves out a grouped secondary vendor's spend on another vendor's contract, which the facility counts", async () => {
    const status = await computeBundleStatus(prisma, bundleId, owner)
    expect(status?.members.find((m) => m.vendorId === vendors.grouped)).toMatchObject({
      currentSpend: 130,
      countsAllPurchases: false,
    })
    const [row] = await membershipsFor("grouped")
    expect(row).toMatchObject({ countsAllPurchases: false, self: { currentSpend: 0 } })
  })

  it("hides the bundle while its primary contract is a draft", async () => {
    const primary = { tieInBundlePrimary: { id: bundleId } }
    await prisma.contract.updateMany({ where: primary, data: { status: "draft" } })
    expect(await membershipsFor("contracted")).toEqual([])
    await prisma.contract.updateMany({ where: primary, data: { status: "expired" } })
    expect(await membershipsFor("contracted")).toHaveLength(1)
    await prisma.contract.updateMany({ where: primary, data: { status: "active" } })
  })

  it("shows nothing to the primary contract's vendor or an outsider when they are not members", async () => {
    expect(await membershipsFor("primary")).toEqual([])
    expect(await membershipsFor("outsider")).toEqual([])
  })
})
