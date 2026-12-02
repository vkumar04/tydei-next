export interface ProcedureVendorSpend {
  procedureId: string
  vendorId: string
  vendorSpend: number
}

export interface VendorContractBenefit {
  vendorId: string
  totalVendorSpend: number
  rebateAmount: number
  priceReductionAmount: number
}

export interface AllocateContractBenefitsInput {
  procedures: ProcedureVendorSpend[]
  vendors: VendorContractBenefit[]
}

export interface ProcedureContractAllocation {
  procedureId: string
  rebateAllocation: number
  priceReductionAllocation: number
  totalContractBenefit: number
}

export interface AllocateContractBenefitsResult {
  allocations: Map<string, ProcedureContractAllocation>
  vendorRebateAllocations: Map<string, number>
  vendorPriceReductionAllocations: Map<string, number>
}

export function allocateContractBenefitsToProcedures(
  input: AllocateContractBenefitsInput,
): AllocateContractBenefitsResult {
  const allocations = new Map<string, ProcedureContractAllocation>()
  const vendorRebateAllocations = new Map<string, number>()
  const vendorPriceReductionAllocations = new Map<string, number>()

  for (const p of input.procedures) {
    if (!allocations.has(p.procedureId)) {
      allocations.set(p.procedureId, {
        procedureId: p.procedureId,
        rebateAllocation: 0,
        priceReductionAllocation: 0,
        totalContractBenefit: 0,
      })
    }
  }

  for (const v of input.vendors) {
    if (!vendorRebateAllocations.has(v.vendorId)) {
      vendorRebateAllocations.set(v.vendorId, 0)
    }
    if (!vendorPriceReductionAllocations.has(v.vendorId)) {
      vendorPriceReductionAllocations.set(v.vendorId, 0)
    }
  }

  for (const vendor of input.vendors) {
    const procsForVendor = input.procedures.filter(
      (p) => p.vendorId === vendor.vendorId,
    )

    const procedureSumSpend = procsForVendor.reduce(
      (sum, p) => sum + p.vendorSpend,
      0,
    )
    const denom =
      procedureSumSpend > 0 ? procedureSumSpend : vendor.totalVendorSpend

    if (denom <= 0) {
      continue
    }

    const rebateBudget = Math.max(0, vendor.rebateAmount)
    const priceReductionBudget = Math.max(0, vendor.priceReductionAmount)

    let vendorRebateTotal = 0
    let vendorPriceReductionTotal = 0

    for (const p of procsForVendor) {
      if (p.vendorSpend <= 0) continue
      const share = p.vendorSpend / denom
      const rebateShare = rebateBudget * share
      const priceReductionShare = priceReductionBudget * share

      const existing = allocations.get(p.procedureId)
      if (!existing) continue

      existing.rebateAllocation += rebateShare
      existing.priceReductionAllocation += priceReductionShare
      existing.totalContractBenefit =
        existing.rebateAllocation + existing.priceReductionAllocation

      vendorRebateTotal += rebateShare
      vendorPriceReductionTotal += priceReductionShare
    }

    vendorRebateAllocations.set(
      vendor.vendorId,
      (vendorRebateAllocations.get(vendor.vendorId) ?? 0) + vendorRebateTotal,
    )
    vendorPriceReductionAllocations.set(
      vendor.vendorId,
      (vendorPriceReductionAllocations.get(vendor.vendorId) ?? 0) +
        vendorPriceReductionTotal,
    )
  }

  return {
    allocations,
    vendorRebateAllocations,
    vendorPriceReductionAllocations,
  }
}

export interface CaseMarginInputs {
  reimbursement: number
  costs: number
}

export interface ContractBenefitAllocation {
  rebateAllocation: number
  priceReductionAllocation: number
  totalContractBenefit?: number
}

export interface MarginV2Result {
  standardMargin: number
  standardMarginPercent: number
  trueMargin: number
  trueMarginPercent: number
  rebateContribution: number
  priceReductionContribution: number
  totalContractBenefit: number
}

export function calculateMarginsV2(
  caseData: CaseMarginInputs,
  allocation: ContractBenefitAllocation,
): MarginV2Result {
  const rebate = Math.max(0, allocation.rebateAllocation)
  const priceReduction = Math.max(0, allocation.priceReductionAllocation)
  const totalContractBenefit =
    allocation.totalContractBenefit ?? rebate + priceReduction

  const revenue = caseData.reimbursement
  const standardMargin = revenue - caseData.costs
  const trueMargin = standardMargin + totalContractBenefit

  const hasRevenue = revenue > 0
  const standardMarginPercent = hasRevenue
    ? (standardMargin / revenue) * 100
    : 0
  const trueMarginPercent = hasRevenue ? (trueMargin / revenue) * 100 : 0

  return {
    standardMargin,
    standardMarginPercent,
    trueMargin,
    trueMarginPercent,
    rebateContribution: rebate,
    priceReductionContribution: priceReduction,
    totalContractBenefit,
  }
}
