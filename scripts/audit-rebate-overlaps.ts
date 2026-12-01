import { prisma } from "@/lib/db"
import {
  AUTO_ACCRUAL_PREFIXES,
  MANUAL_ADJUSTMENT_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"

const isAuto = (notes: string | null) =>
  notes != null && AUTO_ACCRUAL_PREFIXES.some((p) => notes.startsWith(p))

const day = (d: Date) => d.toISOString().slice(0, 10)

async function main() {
  const rows = await prisma.rebate.findMany({
    where: { rebateEarned: { gt: 0 } },
    select: {
      id: true,
      contractId: true,
      rebateEarned: true,
      payPeriodStart: true,
      payPeriodEnd: true,
      notes: true,
      contract: { select: { name: true, facility: { select: { name: true } } } },
    },
    orderBy: [{ contractId: "asc" }, { payPeriodStart: "asc" }],
  })

  const byContract = new Map<string, typeof rows>()
  for (const r of rows) {
    const list = byContract.get(r.contractId) ?? []
    list.push(r)
    byContract.set(r.contractId, list)
  }

  const findings: Array<{
    contract: string
    facility: string
    manualId: string
    manualDate: string
    manualEarned: number
    adjustment: boolean
    autoPeriod: string
    autoEarned: number
  }> = []
  const contractsAffected = new Set<string>()
  let manualTotal = 0

  for (const [contractId, list] of byContract) {
    const autos = list.filter((r) => isAuto(r.notes))
    const manuals = list.filter((r) => !isAuto(r.notes))
    for (const m of manuals) {
      const hits = autos.filter(
        (a) => a.payPeriodStart <= m.payPeriodEnd && a.payPeriodEnd >= m.payPeriodStart,
      )
      if (hits.length === 0) continue
      contractsAffected.add(contractId)
      manualTotal += Number(m.rebateEarned)
      for (const a of hits) {
        findings.push({
          contract: m.contract.name,
          facility: m.contract.facility?.name ?? "—",
          manualId: m.id,
          manualDate: `${day(m.payPeriodStart)}..${day(m.payPeriodEnd)}`,
          manualEarned: Number(m.rebateEarned),
          adjustment: (m.notes ?? "").startsWith(MANUAL_ADJUSTMENT_PREFIX),
          autoPeriod: `${day(a.payPeriodStart)}..${day(a.payPeriodEnd)}`,
          autoEarned: Number(a.rebateEarned),
        })
      }
    }
  }

  if (findings.length > 0) console.table(findings)
  const manualRows = new Set(findings.map((f) => f.manualId))
  const unconfirmed = new Set(
    findings.filter((f) => !f.adjustment).map((f) => f.manualId),
  )
  console.log(
    `contracts with overlaps: ${contractsAffected.size}\n` +
      `manual earned rows overlapping engine accruals: ${manualRows.size} (${unconfirmed.size} not marked ${MANUAL_ADJUSTMENT_PREFIX})\n` +
      `manual earned total on overlapping rows: $${manualTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
  )
}

main()
  .catch((err) => {
    console.error("[audit-rebate-overlaps]", err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
