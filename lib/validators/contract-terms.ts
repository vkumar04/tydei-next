import { z } from "zod"
import {
  TermTypeSchema,
  BaselineTypeSchema,
  VolumeTypeSchema,
  RebateTypeSchema,
  RebateMethodSchema,
} from "@/lib/validators"
import { toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"
import { supportsRebateMethodChoice } from "@/lib/contracts/rebate-method-support"
import {
  PLACEHOLDER_TERM_NAME_MESSAGE,
  isPlaceholderTermName,
} from "@/lib/ai/extracted-terms"

const termNameSchema = z
  .string()
  .min(1, "Term name is required")
  .refine((name) => !isPlaceholderTermName(name), {
    message: PLACEHOLDER_TERM_NAME_MESSAGE,
  })

const uncappedIfNegative = (v: unknown): unknown =>
  typeof v === "number" && v < 0 ? undefined : v

const normalizeReferenceNumbers = (v: unknown): unknown => {
  if (v == null) return v
  const raw: string[] = Array.isArray(v)
    ? v.flatMap((entry) =>
        typeof entry === "string" ? entry.split(/[\n,]+/) : [],
      )
    : typeof v === "string"
      ? v.split(/[\n,]+/)
      : []
  return raw.map((s) => s.trim()).filter((s) => s.length > 0)
}

export const tierInputSchema = z.object({
  id: z.string().optional(),
  tierNumber: z.number().int().min(1).default(1),
  tierName: z.string().nullable().optional(),
  spendMin: z.number().min(0).default(0),
  spendMax: z.preprocess(uncappedIfNegative, z.number().min(0).optional()),
  volumeMin: z.number().int().min(0).optional(),
  volumeMax: z.preprocess(uncappedIfNegative, z.number().int().min(0).optional()),
  marketShareMin: z.number().min(0).max(100).optional(),
  marketShareMax: z.preprocess(uncappedIfNegative, z.number().min(0).max(100).optional()),
  rebateType: RebateTypeSchema.default("percent_of_spend"),
  rebateValue: z.number().min(0).default(0),
}).superRefine((tier, ctx) => {
  if (tier.rebateType === "percent_of_spend" && tier.rebateValue > 1) {
    const display = toDisplayRebateValue(tier.rebateType, tier.rebateValue)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["rebateValue"],
      message: `Rebate % must be ≤ 100%. Got ${display.toFixed(2)}% (stored fraction ${tier.rebateValue}). If you meant a flat dollar amount, switch Rebate Type to "Fixed $" or "Per Unit".`,
    })
  }
})

export type TierInput = z.infer<typeof tierInputSchema>

export function refineTierOrdering(
  tiers: TierInput[],
  ctx: z.RefinementCtx,
  termType?: string,
): void {
  const skipSpendOverlap =
    termType === "market_share" || termType === "compliance_rebate"
  const sorted = [...tiers].sort((a, b) => a.tierNumber - b.tierNumber)
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]
    const cur = sorted[i]
    if (
      !skipSpendOverlap &&
      prev.spendMax != null &&
      cur.spendMin < prev.spendMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tiers", i, "spendMin"],
        message: `Tier ${cur.tierNumber} spendMin ($${cur.spendMin.toLocaleString()}) overlaps Tier ${prev.tierNumber}'s spendMax ($${prev.spendMax.toLocaleString()}). Set Tier ${cur.tierNumber}.spendMin to $${prev.spendMax.toLocaleString()} or higher (equal is OK — the engine resolves the boundary to the higher tier).`,
      })
    }
    if (
      prev.volumeMax != null &&
      cur.volumeMin != null &&
      cur.volumeMin < prev.volumeMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tiers", i, "volumeMin"],
        message: `Tier ${cur.tierNumber} volumeMin (${cur.volumeMin}) overlaps Tier ${prev.tierNumber}'s volumeMax (${prev.volumeMax}). Equal is OK; strict overlap is not.`,
      })
    }
    if (
      prev.marketShareMax != null &&
      cur.marketShareMin != null &&
      cur.marketShareMin < prev.marketShareMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tiers", i, "marketShareMin"],
        message: `Tier ${cur.tierNumber} marketShareMin (${cur.marketShareMin}%) overlaps Tier ${prev.tierNumber}'s marketShareMax (${prev.marketShareMax}%). Equal is OK; strict overlap is not.`,
      })
    }
  }
}

export function refineProductCategoryScope(
  value: {
    volumeType?: string
    appliesTo?: string
    scopedCategoryIds?: string[]
  },
  ctx: z.RefinementCtx,
): void {
  if (value.volumeType !== "product_category") return
  if (
    value.appliesTo !== "specific_category" ||
    (value.scopedCategoryIds ?? []).length === 0
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["scopedCategoryIds"],
      message:
        "Select at least one product category — 'Product category (units)' counts volume by category, so the scope can't be All Products.",
    })
  }
}

export function refineRebateMethod(
  value: { termType?: string; rebateMethod?: string },
  ctx: z.RefinementCtx,
): void {
  if (value.rebateMethod !== "marginal") return
  if (supportsRebateMethodChoice(value.termType)) return
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ["rebateMethod"],
    message:
      "Marginal applies only to tiered spend, volume, per-use, PO and payment rebate terms. Use Cumulative for this term type.",
  })
}

export function refineCategoryScopeChosen(
  value: {
    termName?: string
    termType?: string
    appliesTo?: string
    scopedCategoryIds?: string[]
    scopedCategoryId?: string
  },
  ctx: z.RefinementCtx,
): void {
  if (value.appliesTo !== "specific_category") return
  if (
    value.termType === "carve_out" ||
    value.termType === "market_share" ||
    value.termType === "market_share_price_reduction"
  ) {
    return
  }
  if ((value.scopedCategoryIds ?? []).length > 0 || value.scopedCategoryId) return
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ["scopedCategoryIds"],
    message: `"${value.termName ?? "This term"}" is limited to a specific category, but no category is chosen. Pick the category, or set Product Scope to All Products.`,
  })
}

export const createTermSchema = z.object({
  contractId: z.string().min(1, "Contract ID is required"),
  termName: termNameSchema,
  termType: TermTypeSchema.default("spend_rebate"),
  baselineType: BaselineTypeSchema.default("spend_based"),
  evaluationPeriod: z.string().optional().default("annual"),
  paymentTiming: z.string().optional().default("quarterly"),
  appliesTo: z.string().optional().default("all_products"),
  rebateMethod: RebateMethodSchema.default("cumulative"),
  effectiveStart: z.string().min(1, "Start date is required"),
  effectiveEnd: z.string(),
  volumeType: VolumeTypeSchema.optional(),
  spendBaseline: z.number().min(0).optional(),
  volumeBaseline: z.number().int().min(0).optional(),
  growthBaselinePercent: z.number().min(0).max(100).optional(),
  growthOnly: z.boolean().optional(),
  desiredMarketShare: z.number().min(0).max(100).optional(),
  scopedCategoryId: z.string().optional(),
  scopedCategoryIds: z.array(z.string()).optional(),
  scopedItemNumbers: z.array(z.string()).optional(),
  cptCodes: z.array(z.string()).optional(),
  referenceNumbers: z.preprocess(normalizeReferenceNumbers, z.array(z.string()).optional()),
  capitalCost: z.number().nullable().optional(),
  interestRate: z.number().nullable().optional(),
  termMonths: z.number().int().nullable().optional(),
  downPayment: z.number().min(0).nullish(),
  paymentCadence: z.enum(["monthly", "quarterly", "semi_annual", "annual"]).optional(),
  minimumPurchaseCommitment: z.number().min(0).nullish(),
  shortfallHandling: z
    .enum(["bill_immediately", "carry_forward"])
    .nullable()
    .optional(),
  amortizationShape: z.enum(["symmetrical", "custom"]).nullish(),
  customAmortizationRows: z
    .array(
      z.object({
        periodNumber: z.number().int().min(1),
        amortizationDue: z.number().min(0),
      }),
    )
    .optional(),
  tiers: z.array(tierInputSchema).optional().default([]),
})

const _createTermSchemaBase = createTermSchema
export const createTermSchemaWithTierCheck = _createTermSchemaBase.superRefine(
  (value, ctx) => {
    refineTierOrdering(value.tiers ?? [], ctx, value.termType)
    refineProductCategoryScope(value, ctx)
    refineCategoryScopeChosen(value, ctx)
    refineRebateMethod(value, ctx)
  },
)

export type CreateTermInput = z.infer<typeof createTermSchema>

export const updateTermSchema = createTermSchema.partial().omit({ contractId: true })

export type UpdateTermInput = z.infer<typeof updateTermSchema>

export const termFormSchema = z.object({
  id: z.string().optional(),
  termName: termNameSchema,
  termType: TermTypeSchema.default("spend_rebate"),
  baselineType: BaselineTypeSchema.default("spend_based"),
  evaluationPeriod: z.string().optional().default("annual"),
  paymentTiming: z.string().optional().default("quarterly"),
  appliesTo: z.string().optional().default("all_products"),
  rebateMethod: RebateMethodSchema.default("cumulative"),
  effectiveStart: z.string().min(1, "Start date is required"),
  effectiveEnd: z.string(),
  volumeType: VolumeTypeSchema.optional(),
  spendBaseline: z.number().min(0).optional(),
  volumeBaseline: z.number().int().min(0).optional(),
  growthBaselinePercent: z.number().min(0).max(100).optional(),
  growthOnly: z.boolean().optional(),
  desiredMarketShare: z.number().min(0).max(100).optional(),
  scopedCategoryId: z.string().optional(),
  scopedCategoryIds: z.array(z.string()).optional(),
  scopedItemNumbers: z.array(z.string()).optional(),
  cptCodes: z.array(z.string()).optional(),
  referenceNumbers: z.preprocess(normalizeReferenceNumbers, z.array(z.string()).optional()),
  capitalCost: z.number().nullable().optional(),
  interestRate: z.number().nullable().optional(),
  termMonths: z.number().int().nullable().optional(),
  downPayment: z.number().min(0).nullish(),
  paymentCadence: z.enum(["monthly", "quarterly", "semi_annual", "annual"]).optional(),
  minimumPurchaseCommitment: z.number().min(0).nullish(),
  shortfallHandling: z
    .enum(["bill_immediately", "carry_forward"])
    .nullable()
    .optional(),
  amortizationShape: z.enum(["symmetrical", "custom"]).nullish(),
  customAmortizationRows: z
    .array(
      z.object({
        periodNumber: z.number().int().min(1),
        amortizationDue: z.number().min(0),
      }),
    )
    .optional(),
  tiers: z.array(tierInputSchema).default([]),
})

export const termFormSchemaWithTierCheck = termFormSchema.superRefine(
  (value, ctx) => {
    refineTierOrdering(value.tiers ?? [], ctx, value.termType)
    refineProductCategoryScope(value, ctx)
    refineCategoryScopeChosen(value, ctx)
    refineRebateMethod(value, ctx)
  },
)

export type TermFormValues = z.infer<typeof termFormSchema>
