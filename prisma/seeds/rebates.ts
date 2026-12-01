import type { PrismaClient } from "@/lib/generated/prisma/client"
import { AUTO_ACCRUAL_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { recomputeAccrualForContractWithFacility } from "@/lib/contracts/recompute/accrual-engine"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

function rand(min: number, max: number) {
  return Math.round((Math.random() * (max - min) + min) * 100) / 100
}

export async function seedRebateAccruals(
  prisma: PrismaClient,
  opts: { facilityIds?: string[] } = {},
) {
  const contracts = await prisma.contract.findMany({
    where: {
      ...engineEligibleContractWhere(),
      facilityId: opts.facilityIds ? { in: opts.facilityIds } : { not: null },
    },
    select: { id: true, facilityId: true },
  })
  for (const c of contracts) {
    if (c.facilityId) await recomputeAccrualForContractWithFacility(c.id, c.facilityId)
  }
  const accrued = await prisma.rebate.count({
    where: { notes: { startsWith: "[auto" }, ...(opts.facilityIds ? { facilityId: { in: opts.facilityIds } } : {}) },
  })
  console.log(`  Rebate accruals: ${accrued} engine rows across ${contracts.length} contracts`)

  const now = new Date()
  const rows = await prisma.rebate.findMany({
    where: {
      notes: { startsWith: AUTO_ACCRUAL_PREFIX },
      collectionDate: null,
      rebateEarned: { gt: 0 },
      payPeriodEnd: { lte: now },
      contract: { contractType: { not: "tie_in" } },
      ...(opts.facilityIds ? { facilityId: { in: opts.facilityIds } } : {}),
    },
    select: { id: true, contractId: true, rebateEarned: true, payPeriodEnd: true, notes: true },
    orderBy: { payPeriodEnd: "asc" },
  })

  const latestByContract = new Map<string, number>()
  for (const r of rows) {
    latestByContract.set(r.contractId, Math.max(latestByContract.get(r.contractId) ?? 0, r.payPeriodEnd.getTime()))
  }

  let collected = 0
  for (const r of rows) {
    if (r.payPeriodEnd.getTime() === latestByContract.get(r.contractId)) continue
    const amount = Math.round(Number(r.rebateEarned) * rand(0.6, 0.95) * 100) / 100
    const collectionDate = new Date(r.payPeriodEnd)
    collectionDate.setDate(collectionDate.getDate() + Math.ceil(rand(20, 60)))
    if (collectionDate > now) collectionDate.setTime(now.getTime())
    await prisma.rebate.update({
      where: { id: r.id },
      data: {
        rebateCollected: amount,
        collectionDate,
        notes: `${r.notes} — Collected ${collectionDate.toDateString()}: vendor payment`,
      },
    })
    collected++
  }

  console.log(`  Rebate collections: ${collected} of ${rows.length} closed accrual periods`)
}
