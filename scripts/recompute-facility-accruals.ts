import { prisma } from "@/lib/db"
import { recomputeAccrualForContractWithFacility } from "@/lib/contracts/recompute/accrual-engine"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

const APPLY = process.argv.includes("--apply")
const facilityName = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "Lighthouse Surgical Center"

async function earnedByContract(facilityId: string): Promise<Map<string, number>> {
  const rows = await prisma.rebate.groupBy({
    by: ["contractId"],
    where: { contract: { facilityId } },
    _sum: { rebateEarned: true },
  })
  return new Map(rows.map((r) => [r.contractId, Number(r._sum.rebateEarned ?? 0)]))
}

async function main() {
  const facility = await prisma.facility.findFirst({ where: { name: facilityName }, select: { id: true } })
  if (!facility) throw new Error(`facility not found: ${facilityName}`)

  const contracts = await prisma.contract.findMany({
    where: { facilityId: facility.id, ...engineEligibleContractWhere() },
    select: { id: true, contractNumber: true },
    orderBy: { contractNumber: "asc" },
  })

  const before = await earnedByContract(facility.id)
  if (APPLY) {
    for (const c of contracts) {
      try {
        await recomputeAccrualForContractWithFacility(c.id, facility.id)
      } catch (err) {
        console.error(`[recompute-facility-accruals] ${c.contractNumber ?? c.id} failed`, err)
        process.exitCode = 1
      }
    }
  }
  const after = APPLY ? await earnedByContract(facility.id) : before

  console.table(
    contracts.map((c) => ({
      contract: c.contractNumber,
      before: Math.round(before.get(c.id) ?? 0),
      ...(APPLY ? { after: Math.round(after.get(c.id) ?? 0) } : {}),
    })),
  )
  if (!APPLY) console.log("dry run: pass --apply to recompute")
}

main()
  .catch((err) => {
    console.error("[recompute-facility-accruals]", err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
