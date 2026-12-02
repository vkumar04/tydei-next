import { z } from "zod"

export const VENDOR_RENEWAL_RISK_BATCH_MAX = 200

export const vendorRenewalRiskBatchInputSchema = z
  .array(z.string().min(1).max(64))
  .max(VENDOR_RENEWAL_RISK_BATCH_MAX)
