import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const facilityRef = { id: "", name: "" }
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    user: { id: "test-user" },
    facility: facilityRef,
  })),
}))
vi.mock("@/lib/actions/analytics/_telemetry", () => ({
  withTelemetry: (_name: string, _ctx: unknown, fn: () => unknown) => fn(),
}))

import { prisma } from "@/lib/db"
import { getCrossVendorTieIns } from "@/lib/actions/analytics/cross-vendor-tie-in"

let hasDb = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL)
if (hasDb) {
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    hasDb = false
  }
}

const tag = `cvtfs-${Date.now()}`
const created = { facilities: [] as string[], vendors: [] as string[], tieIns: [] as string[] }

async function tieIn(facilityId: string, vendorId: string, name: string, status: "active" | "draft") {
  const now = new Date()
  const row = await prisma.crossVendorTieIn.create({
    data: {
      facilityId,
      name: `${tag} ${name}`,
      facilityBonusRate: 1,
      facilityBonusRequirement: "all_compliant",
      status,
      effectiveDate: new Date(now.getTime() - 180 * 86_400_000),
      expirationDate: new Date(now.getTime() + 180 * 86_400_000),
      members: { create: [{ vendorId, minimumSpend: 1_000, rebateContribution: 2 }] },
    },
  })
  created.tieIns.push(row.id)
  return row
}

describe.skipIf(!hasDb)("cross-vendor tie-ins on the Bundles page are scoped to the session facility", () => {
  beforeAll(async () => {
    const caller = await prisma.facility.create({ data: { name: `${tag} caller` } })
    const other = await prisma.facility.create({ data: { name: `${tag} other` } })
    const vendor = await prisma.vendor.create({ data: { name: `${tag} vendor` } })
    created.facilities.push(caller.id, other.id)
    created.vendors.push(vendor.id)
    facilityRef.id = caller.id
    facilityRef.name = caller.name

    await tieIn(caller.id, vendor.id, "own active", "active")
    await tieIn(caller.id, vendor.id, "own draft", "draft")
    await tieIn(other.id, vendor.id, "other facility active", "active")
  }, 60_000)

  afterAll(async () => {
    if (!hasDb) return
    await prisma.crossVendorTieIn.deleteMany({ where: { id: { in: created.tieIns } } })
    await prisma.vendor.deleteMany({ where: { id: { in: created.vendors } } })
    await prisma.facility.deleteMany({ where: { id: { in: created.facilities } } })
  })

  it("lists the caller's own active tie-in and never another facility's", async () => {
    const rows = await getCrossVendorTieIns()
    expect(rows.map((r) => r.name)).toEqual([`${tag} own active`])
    expect(rows[0]?.members.map((m) => m.countsAllPurchases)).toEqual([true])
  }, 60_000)
})
