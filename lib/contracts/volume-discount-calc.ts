export interface VolumeDiscountInputs {
  projectedSpend: number
  currentDiscountPercent: number
  targetSavings: number
}

export interface VolumeDiscountResult {
  requiredDiscountPercent: number
  incrementalDiscountPercent: number
  achievable: boolean
}

export function calculateRequiredDiscount(
  input: VolumeDiscountInputs,
): VolumeDiscountResult {
  if (input.projectedSpend <= 0) {
    return {
      requiredDiscountPercent: 0,
      incrementalDiscountPercent: 0,
      achievable: false,
    }
  }
  const required = input.targetSavings / input.projectedSpend
  const incremental = Math.max(0, required - input.currentDiscountPercent)
  return {
    requiredDiscountPercent: required,
    incrementalDiscountPercent: incremental,
    achievable: required <= 1 && required >= 0,
  }
}

export interface TargetSpendForRebateInput {
  nextTierRate: number
  incrementalRebateTarget: number
}

export function calculateSpendNeededForIncrementalRebate(
  input: TargetSpendForRebateInput,
): number {
  if (input.nextTierRate <= 0) return 0
  return input.incrementalRebateTarget / (input.nextTierRate / 100)
}

export function projectRebateAtTier(input: {
  spend: number
  tierRate: number
}): number {
  if (input.spend <= 0 || input.tierRate <= 0) return 0
  return (input.spend * input.tierRate) / 100
}
