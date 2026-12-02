import { z } from "zod"
import type { VendorContractVariant } from "@/lib/prospective-analysis/vendor-prospective-analyzer"

const CONTRACT_VARIANTS = [
  "USAGE_SPEND",
  "USAGE_VOLUME",
  "USAGE_MARKET_SHARE",
  "CAPITAL_OUTRIGHT",
  "CAPITAL_LEASE",
  "CAPITAL_TIE_IN",
  "SERVICE_FIXED",
  "SERVICE_VARIABLE",
  "GPO",
  "PRICING_ONLY",
] as const satisfies readonly VendorContractVariant[]

const _allVariantsCovered: [
  Exclude<VendorContractVariant, (typeof CONTRACT_VARIANTS)[number]>,
] extends [never]
  ? true
  : never = true
void _allVariantsCovered

export const dealAssumptionsSchema = z.object({
  targetMarginPct: z.number(),
  floorMarginPct: z.number(),
  currentSharePct: z.number().nullable(),
  estimatedSpend: z.number().nullable(),
  estimatedSpendCategory: z.string().nullable(),
  estimatedCategorySpends: z
    .array(z.object({ category: z.string(), spend: z.number().nullable() }))
    .nullable()
    .optional(),
  internalUnitCost: z.number().nullable(),
  contractVariant: z.enum(CONTRACT_VARIANTS),
  capital: z
    .object({
      equipmentCost: z.number(),
      annualMaintenanceCost: z.number(),
      termMonths: z.number(),
      interestRatePct: z.number(),
      discountRatePct: z.number(),
    })
    .nullable(),
})

export type DealAssumptions = z.infer<typeof dealAssumptionsSchema>

export function fractionToWholePct(fraction: number): number {
  return Math.round(fraction * 100 * 1000) / 1000
}
