import { z } from "zod"

export const rebateInsightActionSchema = z.enum([
  "redirect_spend",
  "accelerate_purchase",
  "negotiate_tier",
  "log_collection",
  "review_compliance",
])

export type RebateInsightAction = z.infer<typeof rebateInsightActionSchema>

export const rebateInsightConfidenceSchema = z.enum(["low", "medium", "high"])

export type RebateInsightConfidence = z.infer<typeof rebateInsightConfidenceSchema>

export const rebateInsightSchema = z.object({
  id: z
    .string()
    .describe(
      "Stable slug for this recommendation (kebab-case, deterministic from the citation + action)",
    ),
  rank: z
    .number()
    .describe("Integer rank, 1-indexed; 1 is most actionable"),
  title: z.string().describe("Headline — keep it under ~80 characters"),
  summary: z.string().describe("1-2 sentence pitch the user sees on the card"),
  rationale: z
    .string()
    .describe(
      "3-6 sentence reasoning with tier context and the trade-off. Cite only dollar figures that appear in the input; never compute or estimate a new one.",
    ),
  impactDollars: z
    .number()
    .nullable()
    .describe("Always null: the page shows only computed figures"),
  confidence: rebateInsightConfidenceSchema,
  actionType: rebateInsightActionSchema,
  citedContractIds: z
    .array(z.string())
    .describe(
      "Contract IDs referenced by the recommendation — at least one required so the UI can link back",
    ),
})

export type RebateInsight = z.infer<typeof rebateInsightSchema>

export const rebateInsightsResponseSchema = z
  .object({
    facilityId: z.string(),
    generatedAt: z.string().describe("ISO-8601 timestamp"),
    insights: z.array(rebateInsightSchema),
    observations: z
      .array(z.string())
      .optional()
      .describe("Optional portfolio-level notes that are not actionable items"),
  })
  .describe(
    "AI Smart Recommendations response: ranked actionable insights plus optional portfolio-level observations.",
  )

export type RebateInsightsResponse = z.infer<typeof rebateInsightsResponseSchema>

export const rebateInsightsInputSchema = z
  .object({
    facilityId: z.string(),
    opportunities: z.array(
      z.object({
        contractId: z.string(),
        contractName: z.string(),
        vendorId: z.string().nullable().optional(),
        vendorName: z.string(),
        currentSpend: z.number(),
        currentTierNumber: z.number().nullable().optional(),
        nextTierNumber: z.number(),
        nextTierThreshold: z.number(),
        additionalRebate: z.number(),
        daysRemaining: z.number().nullable().optional(),
        rebateCategories: z
          .array(z.string())
          .optional()
          .describe("Categories the opportunity's rebate term covers; empty means all products"),
      }),
    ),
    alerts: z.array(
      z.object({
        id: z.string(),
        kind: z.string(),
        title: z.string(),
        message: z.string(),
        contractId: z.string().nullable().optional(),
        impactDollars: z.number().nullable().optional(),
      }),
    ),
    recentSpend: z.array(
      z.object({
        vendorId: z.string(),
        vendorName: z.string(),
        last90DaysSpend: z.number(),
      }),
    ),
  })
  .describe(
    "Input payload fed to the Rebate Optimizer Claude prompt: engine-ranked opportunities, rule-based alerts, and last-90-days per-vendor spend.",
  )

export type RebateInsightsInput = z.infer<typeof rebateInsightsInputSchema>
