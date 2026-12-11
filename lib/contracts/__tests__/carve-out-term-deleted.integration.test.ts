import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { ensureCarveOutTermFromPricing } from "@/lib/contracts/populate-carveout-terms"
import { TERM_DELETED_AUDIT_ACTION } from "@/lib/contracts/term-audit"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const MARKER = `carve-deleted-${Date.now()}`
const contractIds: string[] = []
const auditIds: string[] = []
let facilityId: string
let vendorId: string
let userId: string

async function makeContract(suffix: string): Promise<string> {
  const c = await prisma.contract.create({
    data: {
      name: `${MARKER}-${suffix}`,
      facilityId,
      vendorId,
      contractType: "usage",
      status: "active",
      effectiveDate: new Date(Date.UTC(2026, 0, 1)),
      expirationDate: new Date(Date.UTC(2026, 11, 31)),
      pricingItems: {
        create: [{ vendorItemNo: `${MARKER}-SKU`, unitPrice: 10, carveOutPercent: 0.05 }],
      },
    },
    select: { id: true },
  })
  contractIds.push(c.id)
  return c.id
}

async function auditDelete(contractId: string, termType: string): Promise<void> {
  const row = await prisma.auditLog.create({
    data: {
      userId,
      action: TERM_DELETED_AUDIT_ACTION,
      entityType: "contractTerm",
      entityId: `${MARKER}-${termType}`,
      metadata: { contractId, before: { termType }, after: null },
    },
    select: { id: true },
  })
  auditIds.push(row.id)
}

d("ensureCarveOutTermFromPricing against the audit log", () => {
  beforeAll(async () => {
    facilityId = (await prisma.facility.findFirstOrThrow({ orderBy: { createdAt: "asc" } })).id
    vendorId = (await prisma.vendor.findFirstOrThrow({ orderBy: { createdAt: "asc" } })).id
    userId = (await prisma.user.findFirstOrThrow()).id
  })

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { id: { in: auditIds } } })
    for (const id of contractIds) {
      await prisma.contractTerm.deleteMany({ where: { contractId: id } })
      await prisma.contractPricing.deleteMany({ where: { contractId: id } })
      await prisma.contract.delete({ where: { id } })
    }
    await prisma.$disconnect()
  })

  it("skips a contract whose carve-out term was deleted and returns the deletion time", async () => {
    const id = await makeContract("deleted")
    await auditDelete(id, "carve_out")
    const r = await ensureCarveOutTermFromPricing(id)
    expect(r.created).toBe(false)
    expect(r.carveOutTermDeletedAt).toBeInstanceOf(Date)
    expect(await prisma.contractTerm.count({ where: { contractId: id } })).toBe(0)
  })

  it("still creates the term when only a non-carve-out term was deleted", async () => {
    const id = await makeContract("other")
    await auditDelete(id, "spend_rebate")
    const r = await ensureCarveOutTermFromPricing(id)
    expect(r.created).toBe(true)
    expect(r.carveOutTermDeletedAt).toBeUndefined()
    expect(
      await prisma.contractTerm.count({ where: { contractId: id, termType: "carve_out" } }),
    ).toBe(1)
  })
})
