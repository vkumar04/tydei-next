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
import { sumFinancedPrincipal } from "@/lib/contracts/capital-line-items"
import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client"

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
  id?: string
  contractType: string | null | undefined
  tieInCapitalContractId?: string | null
  vendorId?: string
  facilityId?: string | null
  tieInCapitalTarget?: TieInCapitalTarget | null
}

export interface CapitalShare {
  earned: number
  collected: number
}

type NumericLike = number | string | { toString(): string } | null | undefined

export interface ContractTypedRebate {
  contract: CapitalApplicationContract | null | undefined
  capitalShare?: CapitalShare
  rebateEarned?: NumericLike
  rebateCollected?: NumericLike
}

export interface CapitalLedgerRow {
  id: string
  rebateEarned?: NumericLike
  rebateCollected?: NumericLike
  payPeriodEnd?: Date | string | null
  collectionDate?: Date | string | null
}

export const CAPITAL_ALLOCATION_NOT_LOADED =
  "A capital-applied rebate reached the cash/capital split without its capital share. Pass the rows through loadTieInCapitalTargets or attachCapitalShares first."

export const FULL_CAPITAL_SHARE: CapitalShare = { earned: 1, collected: 1 }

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
  id: true,
  contractType: true,
  tieInCapitalContractId: true,
  vendorId: true,
  facilityId: true,
} as const

export function attachTieInCapitalTargets<T extends ContractTypedRebate>(
  rows: readonly T[],
  targets: readonly TieInCapitalTarget[],
): T[] {
  const byId = new Map(targets.map((t) => [t.id, t]))
  return rows.map((r) => {
    const link = r.contract?.tieInCapitalContractId ?? null
    if (!r.contract || link === null) return r
    return { ...r, contract: { ...r.contract, tieInCapitalTarget: byId.get(link) ?? null } }
  })
}

export function capitalGroupId(
  contract: CapitalApplicationContract | null | undefined,
): string | null {
  if (!contract) return null
  if (tieInCapitalLinkCounts(contract)) return contract.tieInCapitalContractId ?? null
  if (isCapitalAppliedContractType(contract.contractType)) return contract.id ?? null
  return null
}

export interface CapitalGroupBalance {
  contractType: string | null | undefined
  totalValue?: NumericLike
  capitalLineItems: readonly { contractTotal: NumericLike; initialSales: NumericLike }[]
  payments: readonly { paymentAmount: NumericLike }[]
  creditEntries: readonly { creditAmount: NumericLike }[]
}

export function capitalGroupCapacity(group: CapitalGroupBalance): number {
  const items = group.capitalLineItems.map((i) => ({
    contractTotal: Number(i.contractTotal ?? 0),
    initialSales: Number(i.initialSales ?? 0),
  }))
  const principal =
    items.length > 0
      ? sumFinancedPrincipal(items)
      : group.contractType === "capital" && Number(group.totalValue ?? 0) > 0
        ? Number(group.totalValue)
        : Infinity
  const payments =
    group.payments.reduce((s, p) => s + Number(p.paymentAmount ?? 0), 0) +
    group.creditEntries.reduce((s, c) => s + Number(c.creditAmount ?? 0), 0)
  return Math.max(0, principal - payments)
}

function dateMs(d: Date | string | null | undefined): number {
  if (d == null) return Infinity
  const t = new Date(d).getTime()
  return Number.isNaN(t) ? Infinity : t
}

function allocateShares(
  rows: readonly CapitalLedgerRow[],
  capacity: number,
  amountOf: (r: CapitalLedgerRow) => number,
  dateOf: (r: CapitalLedgerRow) => Date | string | null | undefined,
): Map<string, number> {
  const sorted = [...rows].sort(
    (a, b) => dateMs(dateOf(a)) - dateMs(dateOf(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  const out = new Map<string, number>()
  let remaining = capacity
  for (const r of sorted) {
    const amount = amountOf(r)
    if (amount <= 0) {
      out.set(r.id, 1)
      remaining -= amount
      continue
    }
    if (remaining >= amount) {
      out.set(r.id, 1)
      remaining -= amount
    } else if (remaining <= 0) {
      out.set(r.id, 0)
    } else {
      out.set(r.id, remaining / amount)
      remaining = 0
    }
  }
  return out
}

export function capitalSharesForGroup(
  rows: readonly CapitalLedgerRow[],
  capacity: number,
): Map<string, CapitalShare> {
  const earned = allocateShares(
    rows,
    capacity,
    (r) => Number(r.rebateEarned ?? 0),
    (r) => r.payPeriodEnd,
  )
  const collected = allocateShares(
    rows.filter((r) => r.collectionDate != null),
    capacity,
    (r) => Number(r.rebateCollected ?? 0),
    (r) => r.collectionDate,
  )
  const out = new Map<string, CapitalShare>()
  for (const r of rows) {
    out.set(r.id, { earned: earned.get(r.id) ?? 1, collected: collected.get(r.id) ?? 1 })
  }
  return out
}

export function attachCapitalShares<T extends ContractTypedRebate & { id?: string }>(
  rows: readonly T[],
  shares: ReadonlyMap<string, CapitalShare>,
): T[] {
  return rows.map((r) => {
    if (!isCapitalAppliedContract(r.contract)) return r
    const share = r.id !== undefined ? shares.get(r.id) : undefined
    return share ? { ...r, capitalShare: share } : r
  })
}

type CapitalSplitReader = Pick<PrismaClient, "contract" | "rebate">

const CAPITAL_GROUP_SELECT = {
  id: true,
  vendorId: true,
  facilityId: true,
  contractType: true,
  totalValue: true,
  capitalLineItems: { select: { contractTotal: true, initialSales: true } },
  payments: { select: { paymentAmount: true } },
  creditEntries: { select: { creditAmount: true } },
} as const

export type CapitalLedgerScope = Prisma.ContractWhereInput | null

export async function loadCapitalShares(
  db: CapitalSplitReader,
  groupIds: readonly string[],
  ledgerScope: CapitalLedgerScope,
): Promise<Map<string, CapitalShare>> {
  const out = new Map<string, CapitalShare>()
  if (groupIds.length === 0) return out
  const groups = await db.contract.findMany({
    where: ledgerScope
      ? { AND: [{ id: { in: [...groupIds] } }, ledgerScope] }
      : { id: { in: [...groupIds] } },
    select: CAPITAL_GROUP_SELECT,
  })
  if (groups.length === 0) return out
  const groupMembers: Prisma.ContractWhereInput = {
    OR: [
      { id: { in: groups.map((g) => g.id) } },
      { tieInCapitalContractId: { in: groups.map((g) => g.id) } },
    ],
  }
  const ledger = await db.rebate.findMany({
    where: {
      contract: ledgerScope ? { AND: [groupMembers, ledgerScope] } : groupMembers,
    },
    select: {
      id: true,
      rebateEarned: true,
      rebateCollected: true,
      payPeriodEnd: true,
      collectionDate: true,
      contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
    },
  })
  const tagged = attachTieInCapitalTargets(
    ledger,
    groups.map((g) => ({ id: g.id, vendorId: g.vendorId, facilityId: g.facilityId })),
  )
  const byGroup = new Map<string, CapitalLedgerRow[]>()
  for (const row of tagged) {
    const gid = capitalGroupId(row.contract)
    if (gid === null) continue
    const list = byGroup.get(gid) ?? []
    list.push(row)
    byGroup.set(gid, list)
  }
  for (const g of groups) {
    for (const [id, share] of capitalSharesForGroup(byGroup.get(g.id) ?? [], capitalGroupCapacity(g))) {
      out.set(id, share)
    }
  }
  return out
}

export async function loadTieInCapitalTargets<T extends ContractTypedRebate & { id: string }>(
  db: CapitalSplitReader,
  rows: readonly T[],
  ledgerScope: CapitalLedgerScope,
): Promise<T[]> {
  const ids = [
    ...new Set(
      rows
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
  const withTargets = attachTieInCapitalTargets(rows, targets)
  const groupIds = [
    ...new Set(
      withTargets
        .map((r) => capitalGroupId(r.contract))
        .filter((id): id is string => id !== null),
    ),
  ]
  const attached = attachCapitalShares(
    withTargets,
    await loadCapitalShares(db, groupIds, ledgerScope),
  )
  if (ledgerScope === null) return attached
  return attached.map((r) =>
    isCapitalAppliedContract(r.contract) && !r.capitalShare
      ? { ...r, capitalShare: FULL_CAPITAL_SHARE }
      : r,
  )
}

function scaledRebate<T extends ContractTypedRebate>(
  row: T,
  earnedFactor: number,
  collectedFactor: number,
): T {
  return {
    ...row,
    ...(row.rebateEarned !== undefined
      ? { rebateEarned: Number(row.rebateEarned ?? 0) * earnedFactor }
      : {}),
    ...(row.rebateCollected !== undefined
      ? { rebateCollected: Number(row.rebateCollected ?? 0) * collectedFactor }
      : {}),
  }
}

export function splitRebatesByCapital<T extends ContractTypedRebate>(
  rebates: readonly T[],
  reduce: (rows: readonly T[]) => number,
): RebateCapitalSplit {
  const cashRows: T[] = []
  const capitalRows: T[] = []
  for (const r of rebates) {
    if (!isCapitalAppliedContract(r.contract)) {
      cashRows.push(r)
      continue
    }
    const share = r.capitalShare
    if (!share) throw new Error(CAPITAL_ALLOCATION_NOT_LOADED)
    if (share.earned >= 1 && share.collected >= 1) {
      capitalRows.push(r)
      continue
    }
    capitalRows.push(scaledRebate(r, share.earned, share.collected))
    cashRows.push(scaledRebate(r, 1 - share.earned, 1 - share.collected))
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

export async function loadCollectedCapitalPaydown<
  T extends ContractTypedRebate & CollectedRebateLike & { id: string },
>(db: CapitalSplitReader, rows: readonly T[], ledgerScope: CapitalLedgerScope): Promise<number> {
  return splitCollectedRebates(await loadTieInCapitalTargets(db, rows, ledgerScope)).capitalPaydown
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
