import { z } from "zod"

const money = z.number().finite().gte(-1e12).lte(1e12)
const cases = z.number().finite().gte(0).lte(10_000_000)

export const proformaLineItemsSchema = z.object({
  standardBillingRevenue: money,
  contractualAdjustment: money,
  salaryBenefits: money,
  medicalSupplies: money,
  smallEquipment: money,
  officeExpenses: money,
  legal: money,
  computerServices: money,
  managementFees: money,
  billingCollection: money,
  otherOutsideServices: money,
  insurance: money,
  administrative: money,
  rentTiUtilities: money,
  otherFacility: money,
  repairsMaintenance: money,
  propTax: money,
  stateTaxes: money,
  softwareMaintenance: money,
  equipRentInterestOther: money,
  caseVolume: cases,
})

export const purchaseScenarioSchema = z.object({
  productName: z.string().max(300),
  supplyCostDeltaPerCase: money,
  affectedCases: cases,
  incrementalCases: cases,
  revenueDeltaPerCase: money,
  capitalOutlay: money,
  capitalUsefulLifeYears: z.number().finite().gt(0).lte(100).optional(),
  recurringAnnualCost: money,
  caseReimbursement: z.number().finite().gte(0).lte(1e9).optional(),
})

export const medicareRateOverrideSchema = z.object({
  group: z.string().trim().min(1).max(200),
  label: z.string().max(200).optional(),
  code: z.string().max(60),
  medicareRate: z.number().finite().gte(0).lte(1_000_000),
  note: z.string().max(500).optional(),
  rateEntered: z.boolean().optional(),
})

export const dividendAssumptionsSchema = z.object({
  dcfPctOfEbitda: z.number().finite().gte(0).lte(1),
  discountRatePct: z.number().finite().gte(0).lte(1),
  cashFlowGrowthPct: z.number().finite().gte(-1).lte(1),
  dcfProjectionYears: z.number().finite().gte(1).lte(50),
})

export const dividendProposalPayloadSchema = z.object({
  lineItems: proformaLineItemsSchema,
  purchase: purchaseScenarioSchema,
  assumptions: dividendAssumptionsSchema.optional(),
  payorGroupNames: z.array(z.string().max(200)).max(200).default([]),
  quarterEdits: z
    .record(z.string().max(250), cases)
    .default({})
    .refine((o) => Object.keys(o).length <= 2_000, {
      message: "Too many quarter edits",
    }),
  percentOfMedicare: z.number().finite().gte(0).lte(1_000),
  medicareRateOverride: z.number().finite().gte(0).lte(1e9).nullable(),
  medicareRateSetId: z.string().max(64).nullable().optional(),
  medicareRateOverrides: z.array(medicareRateOverrideSchema).max(500).optional(),
})

export type DividendProposalPayload = z.infer<typeof dividendProposalPayloadSchema>

export const dividendVerdictSchema = z.enum(["accretive", "dilutive", "neutral"])

export const saveDividendProposalSchema = z.object({
  id: z.string().max(64).optional(),
  vendorDivisionId: z.string().max(64).nullable().optional(),
  proformaStatementId: z.string().max(64).nullable().optional(),
  payorVolumeDatasetId: z.string().max(64).nullable().optional(),
  copiedFromProposalId: z.string().max(64).nullable().optional(),
  name: z.string().min(1, "Give the proposal a name").max(200),
  facilityKey: z.string().max(300).nullable(),
  facilityLabel: z.string().min(1).max(300),
  payload: dividendProposalPayloadSchema,
  summary: z.object({
    verdict: dividendVerdictSchema,
    noiImpact: money,
    annualDividendImpact: money,
    netPresentValue: money,
    paybackYears: z.number().finite().gte(0).nullable(),
  }),
})

export type SaveDividendProposalInput = z.infer<typeof saveDividendProposalSchema>

export const dividendProposalImpactInputsSchema = z.object({
  lineItems: proformaLineItemsSchema,
  purchase: purchaseScenarioSchema,
  assumptions: dividendAssumptionsSchema.optional(),
})

export type DividendProposalImpactInputs = z.infer<
  typeof dividendProposalImpactInputsSchema
>

export const contractDcfLinkInputSchema = z.object({
  contractId: z.string().trim().min(1).max(64),
  proposalId: z.string().trim().min(1).max(64),
})

export type ContractDcfLinkInput = z.infer<typeof contractDcfLinkInputSchema>

export const ingestPayorVolumeMetaSchema = z
  .object({
    fileName: z.string().min(1).max(300),
    vendorDivisionId: z.string().max(64).nullable().optional(),
    facilityId: z.string().max(64).optional(),
    adhocName: z.string().trim().min(1).max(200).optional(),
  })
  .refine((v) => Boolean(v.facilityId) !== Boolean(v.adhocName), {
    message: "Provide exactly one of facilityId or adhocName",
  })

export type IngestPayorVolumeMeta = z.infer<typeof ingestPayorVolumeMetaSchema>

export const payorQuarterSchema = z.object({
  year: z.number().int().gte(1900).lte(2200),
  quarter: z.number().int().gte(1).lte(4),
  volume: cases,
})

export const payorProcedureGroupSchema = z.object({
  group: z.string().min(1).max(200),
  quarters: z.array(payorQuarterSchema).max(400),
  totalVolume: cases,
  annualizedVolume: cases,
})

export const payorProcedureGroupsSchema = z
  .array(payorProcedureGroupSchema)
  .max(500)

export const ingestProformaMetaSchema = z
  .object({
    fileName: z.string().min(1).max(300),
    vendorDivisionId: z.string().max(64).nullable().optional(),
    facilityId: z.string().max(64).optional(),
    adhocName: z.string().trim().min(1).max(200).optional(),
  })
  .refine((v) => Boolean(v.facilityId) !== Boolean(v.adhocName), {
    message: "Provide exactly one of facilityId or adhocName",
  })

export type IngestProformaMeta = z.infer<typeof ingestProformaMetaSchema>

export const medicareAscRateSchema = z.object({
  group: z.string().min(1).max(200),
  label: z.string().max(200).optional(),
  code: z.string().max(60),
  medicareRate: z.number().finite().gte(0).lte(1_000_000),
  note: z.string().max(500).optional(),
})

export const medicareRateOverridesSchema = z
  .array(medicareRateOverrideSchema)
  .max(500)

export const medicareAscRatesSchema = z.array(medicareAscRateSchema).max(2_000)

export const ingestMedicareRatesMetaSchema = z.object({
  fileName: z.string().min(1).max(300),
  name: z.string().trim().min(1).max(120),
})

export type IngestMedicareRatesMeta = z.infer<
  typeof ingestMedicareRatesMetaSchema
>
