import { prisma } from "@/lib/db"
import { computeInvoiceValidation, persistInvoiceValidation } from "@/lib/invoices/validation-store"
import { syncPricingErrorAlerts } from "@/lib/alerts/invoice-pricing-alerts"
import { VOID_STATUS } from "@/lib/invoices/status"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"
import { logScriptRevalidateAll } from "@/lib/invoices/revalidate-all-audit"

const USAGE = `Usage: bun scripts/revalidate-invoices.ts "<facility name>" [--apply --actor <user email>]

Re-runs invoice validation (contract price, units, PO quantity, duplicates,
stated total) for every non-void invoice of the facility and stores the result
with persistInvoiceValidation, the same writer the app uses. Dry run unless
--apply: the dry run computes each invoice and reports which stored results
would change.

Idempotent: an invoice whose stored result already matches is skipped, and a
second --apply run changes nothing. With --apply it then syncs the facility's
pricing_error alerts and writes one "invoice.revalidated_all" audit row, the
same action the in-app "Re-validate all" button records, attributed to the
--actor user, which is required with --apply.

Run once per facility after deploying a validation change.`

const ARGS = process.argv.slice(2)
const APPLY = ARGS.includes("--apply")
const actorIndex = ARGS.indexOf("--actor")
const ACTOR_EMAIL = actorIndex >= 0 ? ARGS[actorIndex + 1] : undefined
const CONCURRENCY = 4

async function main() {
  const facilityName = ARGS.find(
    (a, i) => !a.startsWith("--") && (actorIndex < 0 || i !== actorIndex + 1),
  )
  if (ARGS.includes("--help") || ARGS.includes("-h") || !facilityName) {
    console.info(USAGE)
    if (!facilityName && !ARGS.includes("--help") && !ARGS.includes("-h")) process.exitCode = 1
    return
  }
  let actorUserId: string | null = null
  if (APPLY) {
    if (!ACTOR_EMAIL) throw new Error("--apply needs --actor <user email>")
    const actor = await prisma.user.findFirst({
      where: { email: ACTOR_EMAIL.toLowerCase() },
      select: { id: true },
    })
    if (!actor) throw new Error(`user not found: ${ACTOR_EMAIL}`)
    actorUserId = actor.id
  }
  const facility = await prisma.facility.findFirst({
    where: { name: facilityName },
    select: { id: true, name: true },
  })
  if (!facility) throw new Error(`facility not found: ${facilityName}`)

  const invoices = await prisma.invoice.findMany({
    where: { facilityId: facility.id, status: { not: VOID_STATUS } },
    select: { id: true, invoiceNumber: true, validatedAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })

  const computed = await mapInBatchesSettled(invoices, CONCURRENCY, (inv) =>
    computeInvoiceValidation(inv.id, facility.id),
  )
  const changes = computed.flatMap((r) => {
    if (!r.ok) return []
    const neverSaved = r.item.validatedAt === null
    if (!neverSaved && !r.value.savedResultStale) return []
    return [
      {
        id: r.item.id,
        invoice: r.item.invoiceNumber,
        reason: neverSaved ? "not validated" : "stale",
        findings: r.value.discrepancyCount,
        flags: [...r.value.totals.lineFlags, ...r.value.invoiceFlags].join(","),
      },
    ]
  })
  const computeFailures = computed.filter((r) => !r.ok)
  for (const f of computeFailures) {
    if (f.ok) continue
    console.error(`[revalidate-invoices] ${f.item.invoiceNumber} could not be validated`, f.error)
  }

  if (changes.length > 0) console.table(changes.map(({ id: _id, ...row }) => row))

  let written = 0
  let writeFailures = 0
  if (APPLY && changes.length > 0) {
    const persisted = await mapInBatchesSettled(changes, CONCURRENCY, (c) =>
      persistInvoiceValidation(c.id, facility.id),
    )
    for (const p of persisted) {
      if (p.ok) {
        written++
      } else {
        writeFailures++
        console.error(`[revalidate-invoices] ${p.item.invoice} persist failed`, p.error)
      }
    }
  }
  if (actorUserId) {
    await logScriptRevalidateAll({
      actorUserId,
      facilityId: facility.id,
      invoicesProcessed: invoices.length - computeFailures.length - writeFailures,
      invoicesUpdated: written,
      failed: computeFailures.length + writeFailures,
    })
  }
  const alerts = APPLY ? await syncPricingErrorAlerts(facility.id) : null

  console.info(
    JSON.stringify(
      {
        facility: facility.name,
        mode: APPLY ? "apply" : "dry-run",
        invoices: invoices.length,
        unchanged: invoices.length - changes.length - computeFailures.length,
        toUpdate: changes.length,
        withFindings: changes.filter((c) => c.findings > 0).length,
        written,
        failed: computeFailures.length + writeFailures,
        alerts,
      },
      null,
      2,
    ),
  )
  if (computeFailures.length + writeFailures > 0) process.exitCode = 1
}

main()
  .catch((err: unknown) => {
    console.error("[revalidate-invoices] failed", err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
