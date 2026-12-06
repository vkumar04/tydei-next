import { z } from "zod"
import { VENDOR_RENEWAL_MANUAL_STAGES } from "@/lib/renewals/vendor-stages"

export const setVendorRenewalStageInputSchema = z.object({
  contractId: z.string().min(1).max(64),
  stage: z.enum(VENDOR_RENEWAL_MANUAL_STAGES).nullable(),
})

export type SetVendorRenewalStageInput = z.infer<typeof setVendorRenewalStageInputSchema>
