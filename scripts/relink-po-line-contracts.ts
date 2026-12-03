import { prisma } from "@/lib/db"
import { relinkFacilityPurchaseOrders } from "@/lib/purchase-orders/relink"

const USAGE = `Usage: bun scripts/relink-po-line-contracts.ts ["<facility name>"] [--apply --actor <user email>]

Re-resolves every purchase order line of a facility against contract pricing,
with the contract scope the PO would get if it were created today:

- a PO the facility created: contracts the facility holds that cover the PO's
  vendor as primary or grouped vendor;
- a PO the vendor created, or one with no "purchaseOrder.created" audit row
  (vendor-created POs wrote none before lines were linked): contracts at the
  facility on which the PO's vendor is the primary vendor, so a vendor's own
  PO is never linked to a contract it is only a grouped secondary on.

A line whose item number is priced on one of those contracts (in force on the
order date, pricing row in force too) is linked and marked on-contract; every
other line is marked off-contract. When several of those contracts price the
item, the line's existing contract, then the PO's contract, is kept if it is
one of them; otherwise the line is left unlinked (no contract, not
off-contract) and reported, for someone to choose. A legacy " (Exception)" suffix is dropped
from a line that turns out to be on contract; off-contract lines keep their
text. The PO's contract is set when its on-contract lines resolve to one
contract and cleared otherwise.

Cancelled POs are skipped: they count toward no total. Draft, pending,
approved, sent and completed POs are relinked.

--apply writes each changed PO in one transaction together with a
"purchaseOrder.relinked" audit row (before/after contract per PO and per line)
attributed to the --actor user, which is required with --apply.
Default facility: "Lighthouse Surgical Center". Dry run unless --apply.`

const ARGS = process.argv.slice(2)
const APPLY = ARGS.includes("--apply")
const actorIndex = ARGS.indexOf("--actor")
const ACTOR_EMAIL = actorIndex >= 0 ? ARGS[actorIndex + 1] : undefined
const facilityName =
  ARGS.find(
    (a, i) => !a.startsWith("--") && (actorIndex < 0 || i !== actorIndex + 1),
  ) ??
  "Lighthouse Surgical Center"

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

  let actorUserId: string | undefined
  if (APPLY) {
    if (!ACTOR_EMAIL) throw new Error("--apply needs --actor <user email>")
    const actor = await prisma.user.findFirst({
      where: { email: ACTOR_EMAIL.toLowerCase() },
      select: { id: true },
    })
    if (!actor) throw new Error(`user not found: ${ACTOR_EMAIL}`)
    actorUserId = actor.id
  }

  const results = await relinkFacilityPurchaseOrders(
    facility.id,
    actorUserId ? { apply: true, actorUserId } : { apply: false },
  )
  for (const r of results) {
    console.info(
      [
        r.poNumber.padEnd(12),
        r.status.padEnd(10),
        r.origin.padEnd(8),
        `on-contract lines ${r.onContractLinesBefore}/${r.lineCount} -> ${r.onContractLinesAfter}/${r.lineCount}`,
        r.ambiguousLinesAfter > 0
          ? `${r.ambiguousLinesAfter} line(s) priced on several contracts left unlinked`
          : "",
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
