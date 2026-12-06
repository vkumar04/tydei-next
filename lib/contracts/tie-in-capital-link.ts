import type { Prisma } from "@/lib/generated/prisma/client"
import { UserFacingError } from "@/lib/action-result"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"

type ContractReader = Pick<Prisma.TransactionClient, "contract">

export const TIE_IN_CAPITAL_TARGET_TYPE = "capital"

export const TIE_IN_LINK_NOT_FOUND_MESSAGE =
  "The linked capital contract was not found among the contracts this facility owns."
export const TIE_IN_LINK_OTHER_VENDOR_MESSAGE =
  "The linked capital contract belongs to a different vendor. A tie-in can only pay down a capital contract with the same vendor."
export const TIE_IN_LINK_WRONG_TYPE_MESSAGE =
  "The linked contract is not a capital contract. Link a tie-in to a capital contract."
export const TIE_IN_LINK_SELF_MESSAGE = "A contract cannot be linked to itself as its capital contract."
export const TIE_IN_LINK_OWNER_MESSAGE =
  "This contract is owned by another facility. Only the facility that owns it can link it to a capital contract."
export const TIE_IN_LINK_NO_FACILITY_MESSAGE =
  "This submission links a capital contract but names no facility, so the link cannot be checked. Ask the vendor to resubmit it for one facility."
export const TIE_IN_REFERENCE_NOT_FOUND_MESSAGE =
  "No capital contract of yours matches that capital contract reference. Enter the contract number or id of a capital contract this facility owns with you."
export const TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE =
  "That capital contract reference matches more than one of your capital contracts. Enter the contract id instead."

export class TieInLinkError extends UserFacingError {
  constructor(message: string) {
    super(message)
    this.name = "TieInLinkError"
  }
}

export function tieInCapitalTargetWhere(input: {
  facilityId: string
  vendorId: string
  excludeContractId?: string | null
}): Prisma.ContractWhereInput {
  return {
    facilityId: input.facilityId,
    vendorId: input.vendorId,
    contractType: TIE_IN_CAPITAL_TARGET_TYPE,
    ...(input.excludeContractId ? { NOT: { id: input.excludeContractId } } : {}),
  }
}

export async function assertTieInCapitalLinkForFacility(
  db: ContractReader,
  input: {
    targetContractId: string
    facilityId: string
    vendorId: string
    contractId?: string
    ownerFacilityId?: string | null
  },
): Promise<string> {
  if (input.contractId !== undefined && input.contractId === input.targetContractId) {
    throw new TieInLinkError(TIE_IN_LINK_SELF_MESSAGE)
  }
  const owner = input.ownerFacilityId === undefined ? input.facilityId : input.ownerFacilityId
  if (owner !== input.facilityId) throw new TieInLinkError(TIE_IN_LINK_OWNER_MESSAGE)
  const target = await db.contract.findFirst({
    where: { id: input.targetContractId, facilityId: input.facilityId },
    select: { id: true, vendorId: true, contractType: true },
  })
  if (!target) throw new TieInLinkError(TIE_IN_LINK_NOT_FOUND_MESSAGE)
  if (target.vendorId !== input.vendorId) {
    throw new TieInLinkError(TIE_IN_LINK_OTHER_VENDOR_MESSAGE)
  }
  if (target.contractType !== TIE_IN_CAPITAL_TARGET_TYPE) {
    throw new TieInLinkError(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
  }
  return target.id
}

export function tieInReferenceKey(reference: string): string {
  return reference.trim().toLowerCase()
}

export async function resolveVendorTieInCapitalReference(
  db: ContractReader,
  input: {
    reference: string
    vendorId: string
    divisionIds: string[] | undefined
    facilityId: string | null | undefined
  },
): Promise<string> {
  const reference = input.reference.trim()
  const key = tieInReferenceKey(reference)
  const matches = await db.contract.findMany({
    where: {
      AND: [
        contractsPrimaryOwnedByVendor(input.vendorId, input.divisionIds),
        {
          OR: [
            { id: reference },
            { contractNumber: insensitiveEquals(reference) },
          ],
        },
        ...(input.facilityId ? [{ facilityId: input.facilityId }] : []),
      ],
    },
    select: { id: true, contractType: true, contractNumber: true },
    take: 10,
  })
  const hits = matches.filter(
    (m) =>
      m.id === reference ||
      (m.contractNumber != null && tieInReferenceKey(m.contractNumber) === key),
  )
  if (hits.length === 0) throw new TieInLinkError(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE)
  const capital = hits.filter((m) => m.contractType === TIE_IN_CAPITAL_TARGET_TYPE)
  if (capital.length === 0) throw new TieInLinkError(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
  const exact = capital.find((m) => m.id === reference)
  if (exact) return exact.id
  if (capital.length > 1) throw new TieInLinkError(TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE)
  return capital[0]!.id
}

type LockingContractClient = Pick<Prisma.TransactionClient, "contract" | "$executeRaw">

export type ContractRowLock = { id: string; mode: "update" | "share" }

export async function lockContractRows(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  locks: readonly ContractRowLock[],
): Promise<void> {
  const modes = new Map<string, ContractRowLock["mode"]>()
  for (const lock of locks) {
    modes.set(lock.id, modes.get(lock.id) === "update" ? "update" : lock.mode)
  }
  for (const id of [...modes.keys()].sort()) {
    if (modes.get(id) === "update") {
      await tx.$executeRaw`SELECT 1 FROM "contract" WHERE "id" = ${id} FOR UPDATE`
    } else {
      await tx.$executeRaw`SELECT 1 FROM "contract" WHERE "id" = ${id} FOR SHARE`
    }
  }
}

export async function recheckTieInCapitalLinkInTransaction(
  tx: LockingContractClient,
  input: Parameters<typeof assertTieInCapitalLinkForFacility>[1],
): Promise<string> {
  await lockContractRows(tx, [{ id: input.targetContractId, mode: "share" }])
  return assertTieInCapitalLinkForFacility(tx, input)
}

export function capitalChangeStrandsTieInLinks(
  stored: { contractType: string; vendorId: string },
  next: { contractType?: string; vendorId?: string },
): boolean {
  if (stored.contractType !== TIE_IN_CAPITAL_TARGET_TYPE) return false
  if (next.vendorId !== undefined && next.vendorId !== stored.vendorId) return true
  return next.contractType !== undefined && next.contractType !== TIE_IN_CAPITAL_TARGET_TYPE
}

export async function unlinkIncomingTieInLinks(
  tx: LockingContractClient,
  capitalContractId: string,
  alsoLock: readonly ContractRowLock[] = [],
): Promise<string[]> {
  const linked = await tx.contract.findMany({
    where: { tieInCapitalContractId: capitalContractId },
    select: { id: true },
  })
  await lockContractRows(tx, [
    { id: capitalContractId, mode: "update" },
    ...linked.map((c) => ({ id: c.id, mode: "update" as const })),
    ...alsoLock,
  ])
  const cleared = await tx.contract.updateManyAndReturn({
    where: { tieInCapitalContractId: capitalContractId },
    data: { tieInCapitalContractId: null },
    select: { id: true },
  })
  return cleared.map((c) => c.id)
}

export function tieInSiblingContractWhere(capital: {
  id: string
  facilityId: string | null
  vendorId: string
}): Prisma.ContractWhereInput {
  if (!capital.facilityId) return { id: { in: [] } }
  return {
    tieInCapitalContractId: capital.id,
    facilityId: capital.facilityId,
    vendorId: capital.vendorId,
  }
}
