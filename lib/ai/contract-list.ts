import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import {
  CONTRACT_EXPIRING_WINDOW_DAYS,
  daysUntilExpiration,
  effectiveContractStatus,
  effectiveStatusWhere,
  inForceContractWhere,
  type EffectiveContractStatus,
} from "@/lib/contracts/lifecycle-status"
import { isEvergreen } from "@/lib/contracts/evergreen"

export const AI_CONTRACT_LIST_LIMIT = 50

export const AI_CONTRACT_LIST_MAX_WINDOW_DAYS = 3650

export const AI_CONTRACT_LIST_STATUSES = [
  "active",
  "expiring",
  "expired",
  "draft",
  "pending",
] as const satisfies readonly EffectiveContractStatus[]

const MS_PER_DAY = 24 * 60 * 60 * 1000

export interface AiContractListFilter {
  status: EffectiveContractStatus | null
  expiringWithinDays: number | null
}

interface AiContractListRowBase {
  contractId: string
  name: string
  contractNumber: string | null
  status: EffectiveContractStatus
  effectiveDate: string
  expirationDate: string | null
  evergreen: boolean
  daysLeft: number | null
}

export interface FacilityAiContractListRow extends AiContractListRowBase {
  vendor: string
}

export interface VendorAiContractListRow extends AiContractListRowBase {
  facility: string | null
}

export interface AiContractList<Row> {
  basis: string
  asOf: string
  filter: AiContractListFilter
  totalMatching: number
  returned: number
  truncated: boolean
  contracts: Row[]
}

const STATUS_NOTE = `Status is the lifecycle status from the contract's dates, not the stored status field: expiring means in force and ending within ${CONTRACT_EXPIRING_WINDOW_DAYS} days, active means in force and ending later, so active alone leaves out in-force contracts in that window. A contract already marked expiring stays expiring even with more days left, so for "ending in the next N days" questions filter with expiringWithinDays, not status. Draft and pending contracts are reported as draft or pending whatever their dates, while the contracts page's lifecycle counts can count an in-term draft as active or expiring. With no status filter, in-force contracts come first (soonest expiration first), then the rest. daysLeft counts days to the expiration date; evergreen contracts have no expiration date.`

const FACILITY_BASIS = `Contracts your facility owns or participates in. ${STATUS_NOTE}`

const VENDOR_BASIS = `Contracts where your vendor is the primary vendor, limited to the divisions you can see. Contracts you are only a grouped secondary vendor on are not listed. ${STATUS_NOTE}`

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function aiContractListWhere(
  scope: Prisma.ContractWhereInput,
  filter: AiContractListFilter,
  asOf: Date,
): Prisma.ContractWhereInput {
  const clauses: Prisma.ContractWhereInput[] = [scope]
  if (filter.status !== null) clauses.push(effectiveStatusWhere(filter.status, asOf))
  if (filter.expiringWithinDays !== null) {
    clauses.push(inForceContractWhere(asOf))
    clauses.push({
      expirationDate: { lte: new Date(asOf.getTime() + filter.expiringWithinDays * MS_PER_DAY) },
    })
  }
  return { AND: clauses }
}

const ORDER_BY: Prisma.ContractOrderByWithRelationInput[] = [
  { expirationDate: "asc" },
  { id: "asc" },
]

async function findInForceFirst<T>(
  where: Prisma.ContractWhereInput,
  filter: AiContractListFilter,
  asOf: Date,
  find: (where: Prisma.ContractWhereInput, take: number) => Promise<T[]>,
): Promise<T[]> {
  if (filter.status !== null || filter.expiringWithinDays !== null) {
    return find(where, AI_CONTRACT_LIST_LIMIT)
  }
  const inForce = inForceContractWhere(asOf)
  const first = await find({ AND: [where, inForce] }, AI_CONTRACT_LIST_LIMIT)
  const room = AI_CONTRACT_LIST_LIMIT - first.length
  if (room <= 0) return first
  const rest = await find({ AND: [where, { NOT: inForce }] }, room)
  return [...first, ...rest]
}

interface ContractListRecord {
  id: string
  name: string
  contractNumber: string | null
  status: string
  effectiveDate: Date
  expirationDate: Date
}

function baseRow(c: ContractListRecord, asOf: Date): AiContractListRowBase {
  const evergreen = isEvergreen(c.expirationDate)
  return {
    contractId: c.id,
    name: c.name,
    contractNumber: c.contractNumber,
    status: effectiveContractStatus(c, asOf),
    effectiveDate: isoDay(c.effectiveDate),
    expirationDate: evergreen ? null : isoDay(c.expirationDate),
    evergreen,
    daysLeft: evergreen ? null : daysUntilExpiration(c.expirationDate, asOf),
  }
}

function listResult<Row>(
  basis: string,
  filter: AiContractListFilter,
  asOf: Date,
  totalMatching: number,
  contracts: Row[],
): AiContractList<Row> {
  return {
    basis,
    asOf: isoDay(asOf),
    filter,
    totalMatching,
    returned: contracts.length,
    truncated: totalMatching > contracts.length,
    contracts,
  }
}

export async function loadFacilityAiContractList(
  facilityId: string,
  filter: AiContractListFilter,
  asOf: Date = new Date(),
): Promise<AiContractList<FacilityAiContractListRow>> {
  const where = aiContractListWhere(contractsOwnedByFacility(facilityId), filter, asOf)
  const [totalMatching, rows] = await Promise.all([
    prisma.contract.count({ where }),
    findInForceFirst(where, filter, asOf, (w, take) =>
      prisma.contract.findMany({
        where: w,
        orderBy: ORDER_BY,
        take,
        select: {
          id: true,
          name: true,
          contractNumber: true,
          status: true,
          effectiveDate: true,
          expirationDate: true,
          vendor: { select: { name: true } },
        },
      }),
    ),
  ])
  return listResult(
    FACILITY_BASIS,
    filter,
    asOf,
    totalMatching,
    rows.map((c) => ({ ...baseRow(c, asOf), vendor: c.vendor.name })),
  )
}

export async function loadVendorAiContractList(
  vendorId: string,
  divisionIds: string[] | undefined,
  filter: AiContractListFilter,
  asOf: Date = new Date(),
): Promise<AiContractList<VendorAiContractListRow>> {
  const where = aiContractListWhere(
    contractsPrimaryOwnedByVendor(vendorId, divisionIds),
    filter,
    asOf,
  )
  const [totalMatching, rows] = await Promise.all([
    prisma.contract.count({ where }),
    findInForceFirst(where, filter, asOf, (w, take) =>
      prisma.contract.findMany({
        where: w,
        orderBy: ORDER_BY,
        take,
        select: {
          id: true,
          name: true,
          contractNumber: true,
          status: true,
          effectiveDate: true,
          expirationDate: true,
          facility: { select: { name: true } },
        },
      }),
    ),
  ])
  return listResult(
    VENDOR_BASIS,
    filter,
    asOf,
    totalMatching,
    rows.map((c) => ({ ...baseRow(c, asOf), facility: c.facility?.name ?? null })),
  )
}
