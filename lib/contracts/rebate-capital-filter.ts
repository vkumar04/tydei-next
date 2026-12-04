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

export interface TieInCapitalTarget {
  id: string
  vendorId: string
  facilityId: string | null
}

export interface CapitalApplicationContract {
  contractType: string | null | undefined
  tieInCapitalContractId?: string | null
  vendorId?: string
  facilityId?: string | null
  tieInCapitalTarget?: TieInCapitalTarget | null
}

export interface ContractTypedRebate {
  contract: CapitalApplicationContract | null | undefined
}

export const TIE_IN_CAPITAL_TARGET_NOT_LOADED =
  "A linked contract's capital target was not loaded. Pass the rows through loadTieInCapitalTargets or attachTieInCapitalTargets first."

export function tieInCapitalLinkCounts(contract: CapitalApplicationContract): boolean {
  const link = contract.tieInCapitalContractId ?? null
  if (link === null) return false
  const target = contract.tieInCapitalTarget
  if (target === undefined) throw new Error(TIE_IN_CAPITAL_TARGET_NOT_LOADED)
  if (target === null || target.id !== link || target.facilityId === null) return false
  return target.vendorId === contract.vendorId && target.facilityId === contract.facilityId
}

export function isCapitalAppliedContract(
  contract: CapitalApplicationContract | null | undefined,
): boolean {
  if (!contract) return false
  return isCapitalAppliedContractType(contract.contractType) || tieInCapitalLinkCounts(contract)
}

export const CAPITAL_SPLIT_CONTRACT_SELECT = {
  contractType: true,
  tieInCapitalContractId: true,
  vendorId: true,
  facilityId: true,
} as const

export function attachTieInCapitalTargets<T extends ContractTypedRebate>(
  rows: readonly T[],
  targets: readonly TieInCapitalTarget[],
) {
  const byId = new Map(targets.map((t) => [t.id, t]))
  return rows.map((r) => {
    const link = r.contract?.tieInCapitalContractId ?? null
    if (!r.contract || link === null) return r
    return { ...r, contract: { ...r.contract, tieInCapitalTarget: byId.get(link) ?? null } }
  })
}

type TieInCapitalTargetReader = {
  contract: {
    findMany(args: {
      where: { id: { in: string[] } }
      select: { id: true; vendorId: true; facilityId: true }
    }): Promise<TieInCapitalTarget[]>
  }
}

export async function loadTieInCapitalTargets<T extends ContractTypedRebate>(
  db: TieInCapitalTargetReader,
  rows: readonly T[],
) {
  const ids = [
    ...new Set(
      rows
        .filter((r) => r.contract && !isCapitalAppliedContractType(r.contract.contractType))
        .map((r) => r.contract?.tieInCapitalContractId ?? null)
        .filter((id): id is string => id !== null),
    ),
  ]
  const targets =
    ids.length === 0
      ? []
      : await db.contract.findMany({
          where: { id: { in: ids } },
          select: { id: true, vendorId: true, facilityId: true },
        })
  return attachTieInCapitalTargets(rows, targets)
}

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
