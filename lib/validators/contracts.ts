import { z } from "zod"
import { createPaginationSchema } from "./pagination"
import {
  ContractTypeSchema,
  ContractStatusSchema,
  PerformancePeriodSchema,
} from "@/lib/validators"

export const contractFiltersSchema = z.object({
  search: z.string().optional(),
  status: ContractStatusSchema.optional(),
  type: ContractTypeSchema.optional(),
  facilityId: z.string().optional(),
  facilityScope: z.enum(["this", "all", "shared"]).optional().default("this"),
  ...createPaginationSchema(100),
})

export type ContractFilters = z.input<typeof contractFiltersSchema>

const createContractBase = z.object({
  name: z.string().min(1, "Contract name is required"),
  contractNumber: z.string().optional(),
  vendorId: z.string().min(1, "Vendor is required"),
  facilityId: z.string().optional(),
  productCategoryId: z.string().optional(),
  categoryIds: z.array(z.string()),
  contractType: ContractTypeSchema,
  status: ContractStatusSchema,
  effectiveDate: z.string().min(1, "Effective date is required"),
  expirationDate: z.string(),
  autoRenewal: z.boolean(),
  terminationNoticeDays: z.number().int().min(0),
  totalValue: z.number().min(0),
  annualValue: z.number().min(0),
  description: z.string().optional(),
  notes: z.string().optional(),
  gpoAffiliation: z.string().optional(),
  performancePeriod: PerformancePeriodSchema,
  rebatePayPeriod: PerformancePeriodSchema,
  isMultiFacility: z.boolean(),
  isGrouped: z.boolean().optional(),
  additionalVendorIds: z.array(z.string()).optional(),
  facilityIds: z.array(z.string()),
  additionalFacilityIds: z.array(z.string()).optional(),
  tieInCapitalContractId: z.string().trim().min(1).nullable().optional(),
  amortizationShape: z.enum(["symmetrical", "custom"]).optional(),
  complianceRate: z.number().min(0).max(100).nullable().optional(),
  currentMarketShare: z.number().min(0).max(100).nullable().optional(),
  marketShareCommitment: z.number().min(0).max(100).nullable().optional(),
  marketShareCommitmentByCategory: z
    .array(
      z.object({
        category: z.string().min(1),
        commitmentPct: z.number().min(0).max(100),
      }),
    )
    .nullable()
    .optional(),
  idempotencyKey: z.string().min(1).optional(),
})

export const createContractSchema = createContractBase

export type CreateContractInput = z.infer<typeof createContractSchema>

export const updateContractSchema = createContractBase.partial()

export type UpdateContractInput = z.infer<typeof updateContractSchema>
