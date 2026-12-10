import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { prisma } from "@/lib/db"
import { loadUncontractedVendorIds } from "@/lib/contracts/bundle-compute"

const d = process.env.RUN_INTEGRATION === "1" ? describe : describe.skip

const MARKER = `uncontracted-${Date.now()}`
const day = (s: string) => new Date(`${s}T00:00:00Z`)
const vendorIds: Record<string, string> = {}
let facilityId: string
let otherFacilityId: string

async function vendor(key: string): Promise<string> {
  const v = await prisma.vendor.create({
    data: { name: `${MARKER}-${key}` },
    select: { id: true },
  })
  vendorIds[key] = v.id
  return v.id
}

async function contract(input: {
  vendorId: string
  status: "draft" | "active" | "expired"
  from: string
  to: string
  facility?: string
  additionalVendorIds?: string[]
}) {
  await prisma.contract.create({
    data: {
      name: MARKER,
      contractType: "usage",
      facilityId: input.facility ?? facilityId,
      vendorId: input.vendorId,
      additionalVendorIds: input.additionalVendorIds ?? [],
      status: input.status,
      effectiveDate: day(input.from),
      expirationDate: day(input.to),
    },
  })
}

d("which bundle vendors have no contract", () => {
  beforeAll(async () => {
    const facility = async (suffix: string) =>
      (
        await prisma.facility.create({
          data: { name: `${MARKER}-${suffix}`, type: "hospital" },
          select: { id: true },
        })
      ).id
    facilityId = await facility("caller")
    otherFacilityId = await facility("other")

    await vendor("none")
    const grouped = await vendor("grouped")
    const year = { from: "2026-01-01", to: "2026-12-31" }
    await contract({ vendorId: await vendor("draft"), status: "draft", ...year })
    await contract({ vendorId: await vendor("elsewhere"), status: "active", ...year, facility: otherFacilityId })
    await contract({ vendorId: await vendor("ended-before"), status: "expired", from: "2025-01-01", to: "2025-12-31" })
    await contract({ vendorId: await vendor("starts-after"), status: "active", from: "2027-01-01", to: "2027-12-31" })
    await contract({ vendorId: await vendor("ended-inside"), status: "expired", from: "2025-01-01", to: "2026-03-31" })
    await contract({ vendorId: await vendor("first-day"), status: "expired", from: "2025-01-01", to: "2026-01-01" })
    await contract({
      vendorId: await vendor("active"),
      status: "active",
      ...year,
      additionalVendorIds: [grouped],
    })
  })

  afterAll(async () => {
    await prisma.contract.deleteMany({ where: { name: MARKER } })
    await prisma.vendor.deleteMany({ where: { name: { startsWith: MARKER } } })
    await prisma.facility.deleteMany({ where: { name: { startsWith: MARKER } } })
  })

  it("needs an engine-eligible contract at the facility that overlaps the window", async () => {
    const uncontracted = await loadUncontractedVendorIds(prisma, {
      facilityId,
      vendorIds: Object.values(vendorIds),
      windowStart: new Date("2026-01-01T09:30:00Z"),
      windowEnd: day("2026-12-31"),
    })
    const keys = Object.keys(vendorIds).filter((k) => uncontracted.has(vendorIds[k]!))
    expect(keys.sort()).toEqual(["draft", "elsewhere", "ended-before", "none", "starts-after"])
  })
})
