import type { Prisma } from "@/lib/generated/prisma/client"
import { UserFacingError } from "@/lib/action-result"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"

type ContractReader = Pick<Prisma.TransactionClient, "contract">

export const TIE_IN_CAPITAL_TARGET_TYPE = "capital"

export const TIE_IN_LINK_NOT_FOUND_MESSAGE =
  "The linked capital contract was not found among this facility's contracts."
export const TIE_IN_LINK_OTHER_VENDOR_MESSAGE =
  "The linked capital contract belongs to a different vendor. A tie-in can only pay down a capital contract with the same vendor."
export const TIE_IN_LINK_WRONG_TYPE_MESSAGE =
  "The linked contract is not a capital contract. Link a tie-in to a capital contract."
export const TIE_IN_LINK_SELF_MESSAGE = "A contract cannot be linked to itself as its capital contract."
export const TIE_IN_REFERENCE_NOT_FOUND_MESSAGE =
  "No capital contract of yours matches that capital contract reference. Enter the contract number or id of a capital contract you hold with this facility."
export const TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE =
  "That capital contract reference matches more than one of your capital contracts. Enter the contract id instead."

export async function assertTieInCapitalLinkForFacility(
  db: ContractReader,
  input: {
    targetContractId: string
    facilityId: string
    vendorId: string
    contractId?: string
  },
): Promise<string> {
  if (input.contractId !== undefined && input.contractId === input.targetContractId) {
    throw new UserFacingError(TIE_IN_LINK_SELF_MESSAGE)
  }
  const target = await db.contract.findFirst({
    where: {
      AND: [{ id: input.targetContractId }, contractsOwnedByFacility(input.facilityId)],
    },
    select: { id: true, vendorId: true, contractType: true },
  })
  if (!target) throw new UserFacingError(TIE_IN_LINK_NOT_FOUND_MESSAGE)
  if (target.vendorId !== input.vendorId) {
    throw new UserFacingError(TIE_IN_LINK_OTHER_VENDOR_MESSAGE)
  }
  if (target.contractType !== TIE_IN_CAPITAL_TARGET_TYPE) {
    throw new UserFacingError(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
  }
  return target.id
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
  const matches = await db.contract.findMany({
    where: {
      AND: [
        contractsPrimaryOwnedByVendor(input.vendorId, input.divisionIds),
        { OR: [{ id: reference }, { contractNumber: reference }] },
        ...(input.facilityId ? [contractsOwnedByFacility(input.facilityId)] : []),
      ],
    },
    select: { id: true, contractType: true },
    take: 10,
  })
  if (matches.length === 0) throw new UserFacingError(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE)
  const capital = matches.filter((m) => m.contractType === TIE_IN_CAPITAL_TARGET_TYPE)
  if (capital.length === 0) throw new UserFacingError(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
  const exact = capital.find((m) => m.id === reference)
  if (exact) return exact.id
  if (capital.length > 1) throw new UserFacingError(TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE)
  return capital[0]!.id
}
