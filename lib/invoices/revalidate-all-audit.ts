import { logAudit } from "@/lib/audit"

export const INVOICE_REVALIDATED_ALL_ACTION = "invoice.revalidated_all"

export async function logScriptRevalidateAll(input: {
  actorUserId: string
  facilityId: string
  invoicesProcessed: number
  invoicesUpdated: number
  failed: number
}): Promise<void> {
  await logAudit({
    userId: input.actorUserId,
    action: INVOICE_REVALIDATED_ALL_ACTION,
    entityType: "invoice",
    metadata: {
      invoicesProcessed: input.invoicesProcessed,
      invoicesUpdated: input.invoicesUpdated,
      failed: input.failed,
      more: false,
      source: "script",
      facilityId: input.facilityId,
    },
  })
}
