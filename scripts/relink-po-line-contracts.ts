import { prisma } from "@/lib/db"
import { relinkFacilityPurchaseOrders } from "@/lib/purchase-orders/relink"

const USAGE = `Usage: bun scripts/relink-po-line-contracts.ts ["<facility name>"] [--apply]

Re-resolves every purchase order line of a facility against contract pricing:
a line whose item number is priced on a contract the facility holds with the
PO's vendor (in force on the order date) is linked to that contract and marked
on-contract; every other line is marked off-contract. The PO's contract is set
when its on-contract lines resolve to one contract and cleared otherwise.

Purchase orders written before lines were linked on create keep their stored
off-contract flags until this runs. Default facility:
"Lighthouse Surgical Center". Dry run unless --apply.`

const ARGS = process.argv.slice(2)
const APPLY = ARGS.includes("--apply")
const facilityName = ARGS.find((a) => !a.startsWith("--")) ?? "Lighthouse Surgical Center"

async function main() {
  if (ARGS.includes("--help") || ARGS.includes("-h")) {
    console.info(USAGE)
    return
  }
  const facility = await prisma.facility.findFirst({
    where: { name: facilityName },
    select: { id: true },
  })
  if (!facility) throw new Error(`facility not found: ${facilityName}`)

  const results = await relinkFacilityPurchaseOrders(facility.id, APPLY)
  for (const r of results) {
    console.info(
      [
        r.poNumber.padEnd(12),
        r.status.padEnd(10),
        `on-contract lines ${r.onContractLinesBefore}/${r.lineCount} -> ${r.onContractLinesAfter}/${r.lineCount}`,
        `off-contract PO ${r.isOffContractBefore} -> ${r.isOffContractAfter}`,
        `contract ${r.contractIdBefore ?? "none"} -> ${r.contractIdAfter ?? "none"}`,
        r.changed ? (APPLY ? "updated" : "would update") : "unchanged",
      ].join("  "),
    )
  }
  const changed = results.filter((r) => r.changed).length
  console.info(
    `${APPLY ? "Updated" : "Dry run:"} ${changed} of ${results.length} purchase order(s) at ${facilityName}${APPLY ? "" : " — rerun with --apply to write"}`,
  )
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
