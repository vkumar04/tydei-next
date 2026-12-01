import { prisma } from "@/lib/db"
import { proposeContractDivision } from "@/lib/divisions/propose-contract-division"

const APPLY = process.argv.includes("--apply")

async function main() {
  const vendors = await prisma.vendor.findMany({
    where: { divisions: { some: {} } },
    select: {
      id: true,
      name: true,
      divisions: { select: { id: true, name: true, categories: true } },
    },
    orderBy: { name: "asc" },
  })

  let proposed = 0
  let unresolved = 0
  let written = 0

  for (const vendor of vendors) {
    const divisionName = new Map(vendor.divisions.map((d) => [d.id, d.name]))
    const contracts = await prisma.contract.findMany({
      where: { vendorId: vendor.id, vendorDivisionId: null },
      select: {
        id: true,
        name: true,
        productCategory: { select: { name: true } },
        terms: { select: { categories: true } },
        approvedFromPending: { select: { vendorDivisionId: true } },
      },
      orderBy: { name: "asc" },
    })
    const cogGroups = contracts.length
      ? await prisma.vendorCogRecord.groupBy({
          by: ["contractId", "vendorDivisionId"],
          where: {
            vendorId: vendor.id,
            contractId: { in: contracts.map((c) => c.id) },
            vendorDivisionId: { not: null },
          },
          _count: { _all: true },
        })
      : []
    const cogByContract = new Map<string, Record<string, number>>()
    for (const g of cogGroups) {
      if (!g.contractId || !g.vendorDivisionId) continue
      const counts = cogByContract.get(g.contractId) ?? {}
      counts[g.vendorDivisionId] = (counts[g.vendorDivisionId] ?? 0) + g._count._all
      cogByContract.set(g.contractId, counts)
    }

    console.log(
      `\n${vendor.name} — ${vendor.divisions.length} division(s), ${contracts.length} contract(s) without a division`,
    )

    for (const c of contracts) {
      const proposal = proposeContractDivision({
        pendingDivisionIds: c.approvedFromPending
          .map((p) => p.vendorDivisionId)
          .filter((id): id is string => id !== null),
        cogDivisionCounts: cogByContract.get(c.id) ?? {},
        contractCategories: [
          ...(c.productCategory?.name ? [c.productCategory.name] : []),
          ...c.terms.flatMap((t) => t.categories),
        ],
        divisions: vendor.divisions,
      })

      if (proposal.divisionId === null) {
        unresolved++
        console.log(`  - ${c.name} (${c.id}): unresolved — ${proposal.reason}`)
        continue
      }

      proposed++
      console.log(
        `  + ${c.name} (${c.id}) → ${divisionName.get(proposal.divisionId)} [${proposal.source}: ${proposal.detail}]`,
      )
      if (APPLY) {
        const result = await prisma.contract.updateMany({
          where: { id: c.id, vendorId: vendor.id, vendorDivisionId: null },
          data: { vendorDivisionId: proposal.divisionId },
        })
        written += result.count
      }
    }
  }

  console.log(
    `\n${vendors.length} vendor(s) with divisions · ${proposed} proposed · ${unresolved} unresolved · ${
      APPLY ? `${written} written` : "dry run (pass --apply to write)"
    }`,
  )
}

main()
  .catch((err) => {
    console.error("[backfill-contract-divisions]", err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
