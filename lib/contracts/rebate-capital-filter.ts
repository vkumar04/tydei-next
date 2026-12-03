import {
  sumCollectedOnRebatesEarnedInWindow,
  sumCollectedRebates,
  sumCollectedRebatesInWindow,
  type CollectedRebateLike,
} from "@/lib/contracts/rebate-collected-filter"
import {
  sumEarnedRebatesInWindow,
  type EarnedRebateLike,
} from "@/lib/contracts/rebate-earned-filter"

export interface RebateCapitalAppliedLike extends CollectedRebateLike {}

export function isCapitalAppliedContractType(
  contractType: string | null | undefined,
): boolean {
  return contractType === "tie_in" || contractType === "capital"
}

export function sumRebateAppliedToCapital(
  rebates: readonly RebateCapitalAppliedLike[],
  contractType: string | null | undefined,
): number {
  if (!isCapitalAppliedContractType(contractType)) return 0
  return sumCollectedRebates(rebates)
}

export interface RebateCapitalSplit {
  cash: number
  capitalPaydown: number
  total: number
}

export const EMPTY_REBATE_CAPITAL_SPLIT: RebateCapitalSplit = {
  cash: 0,
  capitalPaydown: 0,
  total: 0,
}

export interface CapitalApplicationContract {
  contractType: string | null | undefined
  tieInCapitalContractId?: string | null
}

export interface ContractTypedRebate {
  contract: CapitalApplicationContract | null | undefined
}

export function isCapitalAppliedContract(
  contract: CapitalApplicationContract | null | undefined,
): boolean {
  if (!contract) return false
  return (
    isCapitalAppliedContractType(contract.contractType) ||
    (contract.tieInCapitalContractId ?? null) !== null
  )
}

export const CAPITAL_SPLIT_CONTRACT_SELECT = {
  contractType: true,
  tieInCapitalContractId: true,
} as const

export function splitRebatesByCapital<T extends ContractTypedRebate>(
  rebates: readonly T[],
  reduce: (rows: readonly T[]) => number,
): RebateCapitalSplit {
  const cashRows: T[] = []
  const capitalRows: T[] = []
  for (const r of rebates) {
    if (isCapitalAppliedContract(r.contract)) capitalRows.push(r)
    else cashRows.push(r)
  }
  return {
    cash: reduce(cashRows),
    capitalPaydown: reduce(capitalRows),
    total: reduce(rebates),
  }
}

export function splitEarnedRebatesInWindow<T extends ContractTypedRebate & EarnedRebateLike>(
  rebates: readonly T[],
  start: Date | null,
  today: Date = new Date(),
): RebateCapitalSplit {
  return splitRebatesByCapital(rebates, (rows) =>
    sumEarnedRebatesInWindow(rows, start, today),
  )
}

export function splitEarnedRebatesLifetime<T extends ContractTypedRebate & EarnedRebateLike>(
  rebates: readonly T[],
  today: Date = new Date(),
): RebateCapitalSplit {
  return splitEarnedRebatesInWindow(rebates, null, today)
}

export function splitCollectedRebates<T extends ContractTypedRebate & CollectedRebateLike>(
  rebates: readonly T[],
): RebateCapitalSplit {
  return splitRebatesByCapital(rebates, (rows) => sumCollectedRebates(rows))
}

export function splitCollectedRebatesInWindow<
  T extends ContractTypedRebate & CollectedRebateLike,
>(rebates: readonly T[], start: Date | null, end: Date): RebateCapitalSplit {
  return splitRebatesByCapital(rebates, (rows) =>
    sumCollectedRebatesInWindow(rows, start, end),
  )
}

export function splitCollectedOnRebatesEarnedInWindow<
  T extends ContractTypedRebate & CollectedRebateLike & Pick<EarnedRebateLike, "payPeriodEnd">,
>(rebates: readonly T[], start: Date | null, today: Date = new Date()): RebateCapitalSplit {
  return splitRebatesByCapital(rebates, (rows) =>
    sumCollectedOnRebatesEarnedInWindow(rows, start, today),
  )
}
