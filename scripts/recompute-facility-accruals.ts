import { prisma } from "@/lib/db"
import { recomputeAccrualForContractWithFacility } from "@/lib/contracts/recompute/accrual-engine"
import { refreshContractMetricsWithFacility } from "@/lib/contracts/refresh-contract-metrics"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"

const USAGE = `Usage: bun scripts/recompute-facility-accruals.ts ["<facility name>"] [--apply]

Recomputes the rebate ledger of every engine-eligible contract (active, expiring,
expired) the facility owns or participates in through contractFacilities.
Default facility: "Lighthouse Surgical Center". Dry run unless --apply.

Per contract, with --apply:
  1. refreshes the stored metrics (refreshContractMetricsWithFacility), which
     compliance and market-share terms read
  2. runs the accrual engine (recomputeAccrualForContractWithFacility)

Skipped, because they need a signed-in request or the Next.js runtime:
  - the tie-in / capital shortfall ledger. It reads the session-gated capital
    schedule. Open each tie-in or capital contract and press Recompute Earned
    Rebates on its Transactions tab to rebuild it.
  - analytics cache invalidation (next/cache tags). Cached analytics reads
    keep serving the old numbers until their cache entries expire or the
    next in-app recompute or import busts them.

Afterwards dispatch the alerts workflow: gh workflow run synthesize-alerts.yml`

const ARGS = process.argv.slice(2)
const APPLY = ARGS.includes("--apply")
const facilityName = ARGS.find((a) => !a.startsWith("--")) ?? "Lighthouse Surgical Center"

async function earnedByContract(contractIds: readonly string[]): Promise<Map<string, number>> {
  const rows = await prisma.rebate.groupBy({
    by: ["contractId"],
    where: { contractId: { in: [...contractIds] } },
    _sum: { rebateEarned: true },
  })
  return new Map(rows.map((r) => [r.contractId, Number(r._sum.rebateEarned ?? 0)]))
}

async function main() {
  if (ARGS.includes("--help") || ARGS.includes("-h")) {
    console.info(USAGE)
    return
  }
  const facility = await prisma.facility.findFirst({ where: { name: facilityName }, select: { id: true } })
  if (!facility) throw new Error(`facility not found: ${facilityName}`)

  const contracts = await prisma.contract.findMany({
    where: { ...engineEligibleContractWhere(), ...contractsOwnedByFacility(facility.id) },
    select: { id: true, contractNumber: true, facilityId: true },
    orderBy: { contractNumber: "asc" },
  })
  const ids = contracts.map((c) => c.id)

  const before = await earnedByContract(ids)
  if (APPLY) {
    for (const c of contracts) {
      try {
        await refreshContractMetricsWithFacility(c.id, facility.id)
      } catch (err) {
        console.error(`[recompute-facility-accruals] ${c.contractNumber ?? c.id} metrics refresh failed`, err)
        process.exitCode = 1
      }
      try {
        await recomputeAccrualForContractWithFacility(c.id, facility.id)
      } catch (err) {
        console.error(`[recompute-facility-accruals] ${c.contractNumber ?? c.id} accrual failed`, err)
        process.exitCode = 1
      }
    }
  }
  const after = APPLY ? await earnedByContract(ids) : before

  console.table(
    contracts.map((c) => ({
      contract: c.contractNumber,
      link: c.facilityId === facility.id ? "owner" : "participant",
      before: Math.round(before.get(c.id) ?? 0),
      ...(APPLY ? { after: Math.round(after.get(c.id) ?? 0) } : {}),
    })),
  )
  if (!APPLY) console.info("dry run: pass --apply to recompute (--help for what it skips)")
}

main()
  .catch((err) => {
    console.error("[recompute-facility-accruals]", err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
