import type { RichContractExtractData } from "@/lib/ai/schemas"

export type ImportableContractExtract = RichContractExtractData & {
  totalValue?: number | null
}

export function toRichExtractedContract(
  flat: Record<string, unknown>,
): ImportableContractExtract {
  type Cadence = "monthly" | "quarterly" | "semi_annual" | "annual"
  const f = flat as {
    contractId?: string | null
    contractNumber?: string | null
    totalValue?: number | null
    tieInDetails?: RichContractExtractData["tieInDetails"]
    capitalCost?: number | null
    termMonths?: number | null
    interestRatePercent?: number | null
    paymentCadence?: Cadence | null
    downPayment?: number | null
  }

  const existing = f.tieInDetails
  const hasFlatCapital =
    f.capitalCost != null ||
    f.downPayment != null ||
    f.interestRatePercent != null ||
    f.termMonths != null

  const tieInDetails =
    existing ??
    (hasFlatCapital
      ? {
          capitalEquipmentValue: f.capitalCost ?? null,
          payoffPeriodMonths: f.termMonths ?? null,
          interestRatePercent: f.interestRatePercent ?? null,
          paymentCadence: f.paymentCadence ?? null,
          downPayment: f.downPayment ?? null,
          linkedProductCategories: null,
        }
      : null)

  return {
    ...(flat as unknown as RichContractExtractData),
    contractId: f.contractId ?? f.contractNumber ?? null,
    totalValue: f.totalValue ?? null,
    tieInDetails,
  }
}

export function toLegacyExtractedContract(rich: RichContractExtractData) {
  return {
    contractName: rich.contractName ?? "Untitled Contract",
    contractNumber: rich.contractId ?? undefined,
    vendorName: rich.vendorName ?? "Unknown Vendor",
    contractType: rich.contractType ?? "usage",
    effectiveDate: rich.effectiveDate ?? null,
    expirationDate: rich.expirationDate ?? null,
    totalValue: undefined,
    capitalCost: rich.tieInDetails?.capitalEquipmentValue ?? undefined,
    termMonths: rich.tieInDetails?.payoffPeriodMonths ?? undefined,
    interestRatePercent:
      rich.tieInDetails?.interestRatePercent ?? undefined,
    paymentCadence: rich.tieInDetails?.paymentCadence ?? undefined,
    downPayment: rich.tieInDetails?.downPayment ?? undefined,
    description: rich.specialConditions?.join(" ") || undefined,
    terms: (rich.terms ?? []).map((t) => {
      const sortedTiers = [...(t.tiers ?? [])].sort(
        (a, b) => (a.tierNumber ?? 0) - (b.tierNumber ?? 0),
      )
      return {
        termName: t.termName,
        termType: t.termType ?? "spend_rebate",
        tiers: sortedTiers.map((tier, idx) => {
          const next = sortedTiers[idx + 1]
          const derivedSpendMax =
            tier.spendMax ??
            (next?.spendMin != null ? next.spendMin - 1 : undefined)
          return {
            tierNumber: tier.tierNumber,
            spendMin: tier.spendMin ?? undefined,
            spendMax: derivedSpendMax,
            rebateType: tier.rebateType ?? undefined,
            rebateValue: tier.rebateValue ?? undefined,
          }
        }),
      }
    }),
  }
}
