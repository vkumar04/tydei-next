import { z } from "zod"
import { ContractTypeSchema } from "@/lib/validators"

const pendingTierSchema = z.object({
  tierNumber: z.number().int().min(1),
  tierName: z.string().nullable().optional(),
  spendMin: z.union([z.number(), z.string()]),
  spendMax: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  volumeMin: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  volumeMax: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  marketShareMin: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  marketShareMax: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  rebateType: z.string().min(1),
  rebateValue: z.union([z.number(), z.string()]),
})

export const pendingTermSchema = z.object({
  termName: z.string().min(1),
  termType: z.string().min(1),
  baselineType: z.string().optional(),
  evaluationPeriod: z.string().optional(),
  paymentTiming: z.string().optional(),
  appliesTo: z.string().optional(),
  rebateMethod: z.string().optional(),
  spendBaseline: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  growthBaselinePercent: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  volumeBaseline: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  desiredMarketShare: z
    .union([z.number(), z.string(), z.null()])
    .optional(),
  volumeType: z.string().nullable().optional(),
  scopedCategoryIds: z.array(z.string()).optional(),
  scopedItemNumbers: z.array(z.string()).optional(),
  cptCodes: z.array(z.string()).optional(),
  effectiveStart: z.string().optional(),
  effectiveEnd: z.string().optional(),
  tiers: z.array(pendingTierSchema).min(1, "Each term must have at least one tier"),
})

const draftPendingTermSchema = pendingTermSchema.extend({
  termName: z.string(),
  tiers: z.array(pendingTierSchema),
})

export const createPendingContractSchema = z.object({
  vendorId: z.string().min(1, "Vendor is required"),
  vendorName: z.string().min(1),
  facilityId: z.string().optional(),
  facilityName: z.string().optional(),
  contractName: z.string().min(1, "Contract name is required"),
  contractType: ContractTypeSchema,
  effectiveDate: z.string().optional(),
  expirationDate: z.string().optional(),
  totalValue: z.number().min(0).optional(),
  contractNumber: z.string().optional(),
  annualValue: z.number().min(0).optional(),
  gpoAffiliation: z.string().optional(),
  performancePeriod: z
    .enum(["monthly", "quarterly", "semi_annual", "annual"])
    .optional(),
  rebatePayPeriod: z
    .enum(["monthly", "quarterly", "semi_annual", "annual"])
    .optional(),
  autoRenewal: z.boolean().optional(),
  terminationNoticeDays: z.number().int().min(0).optional(),
  capitalCost: z.number().min(0).optional(),
  interestRate: z.number().min(0).max(1).optional(),
  termMonths: z.number().int().min(0).optional(),
  downPayment: z.number().min(0).optional(),
  paymentCadence: z.enum(["monthly", "quarterly", "semi_annual", "annual"]).optional(),
  amortizationShape: z.enum(["symmetrical", "custom"]).optional(),
  capitalLineItems: z
    .array(
      z.object({
        description: z.string().min(1),
        itemNumber: z.string().nullable().optional(),
        serialNumber: z.string().nullable().optional(),
        contractTotal: z.number().min(0),
        initialSales: z.number().min(0).default(0),
        interestRate: z.number().min(0).max(1).nullable().optional(),
        termMonths: z.number().int().min(0).nullable().optional(),
        paymentType: z.enum(["fixed", "variable"]).default("fixed"),
        paymentCadence: z
          .enum(["monthly", "quarterly", "semi_annual", "annual"])
          .default("monthly"),
        customRows: z
          .array(
            z.object({
              periodNumber: z.number().int().min(1).max(600),
              amortizationDue: z.number().min(0),
            }),
          )
          .max(600)
          .optional(),
      }),
    )
    .optional(),
  terms: z.array(pendingTermSchema).optional(),
  documents: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        url: z
          .string()
          .min(1)
          .max(500)
          .refine(
            (v) => !/^[a-z][a-z0-9+.-]*:/i.test(v) && !v.startsWith("//"),
            { message: "Document url must be a storage key, not a URL" },
          ),
        type: z.string().max(40).optional(),
        size: z.number().int().nonnegative().optional(),
      }),
    )
    .optional(),
  pricingData: z.any().optional(),
  notes: z.string().optional(),
  division: z.string().optional(),
  vendorDivisionId: z.string().min(1).nullable().optional(),
  tieInContractId: z.string().optional(),
})

export type CreatePendingContractInput = z.infer<typeof createPendingContractSchema>

export const updatePendingContractSchema = createPendingContractSchema
  .omit({ vendorDivisionId: true })
  .partial()
  .extend({
    tieInContractId: z.string().nullable().optional(),
    terms: z.array(draftPendingTermSchema).optional(),
  })

export type UpdatePendingContractInput = z.infer<typeof updatePendingContractSchema>

export const draftPendingContractSchema = createPendingContractSchema.partial().extend({
  contractName: z.string().trim().min(1, "Give the draft a contract name"),
  terms: z.array(draftPendingTermSchema).optional(),
})

export type DraftPendingContractInput = z.infer<typeof draftPendingContractSchema>

export const reviewPendingContractSchema = z.object({
  reviewedBy: z.string().min(1),
  notes: z.string().optional(),
})

export type ReviewPendingContractInput = z.infer<typeof reviewPendingContractSchema>

export const MAX_SUBMISSION_FACILITIES = 50
