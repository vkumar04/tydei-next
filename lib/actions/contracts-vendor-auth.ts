import { Prisma } from "@/lib/generated/prisma/client"

export function vendorOwnershipWhere(vendorId: string): Prisma.ContractWhereInput {
  return { OR: [{ vendorId }, { additionalVendorIds: { has: vendorId } }] }
}

export function contractDivisionVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput | undefined {
  if (divisionIds === undefined) return undefined
  const branches: Prisma.ContractWhereInput[] = [
    { vendorDivisionId: null },
    { vendorId: { not: vendorId } },
  ]
  if (divisionIds.length > 0) {
    branches.splice(1, 0, { vendorDivisionId: { in: divisionIds } })
  }
  return { OR: branches }
}

export function contractsOwnedByVendor(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput {
  const ownership = vendorOwnershipWhere(vendorId)
  const division = contractDivisionVisibleWhere(vendorId, divisionIds)
  if (!division) return ownership
  return { AND: [ownership, division] }
}

function ownDivisionWhere(divisionIds: string[]): Prisma.ContractWhereInput {
  if (divisionIds.length === 0) return { vendorDivisionId: null }
  return { OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: divisionIds } }] }
}

export function contractsPrimaryOwnedByVendor(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput {
  if (divisionIds === undefined) return { vendorId }
  return { AND: [{ vendorId }, ownDivisionWhere(divisionIds)] }
}

export function primaryContractOwnershipWhereVendor(
  id: string,
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput {
  return { AND: [{ id }, contractsPrimaryOwnedByVendor(vendorId, divisionIds)] }
}

export function purchaseOrderLinesVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.PurchaseOrderWhereInput {
  if (divisionIds === undefined) return {}
  return {
    lineItems: {
      none: { contract: { NOT: contractsOwnedByVendor(vendorId, divisionIds) } },
    },
  }
}

export function purchaseOrderLinesPrimaryWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.PurchaseOrderWhereInput {
  return {
    lineItems: {
      none: {
        contract: { NOT: contractsPrimaryOwnedByVendor(vendorId, divisionIds) },
      },
    },
  }
}

export function purchaseOrderPrimaryVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.PurchaseOrderWhereInput {
  return {
    AND: [
      { vendorId },
      optionalPrimaryContractVisibleWhere(vendorId, divisionIds),
      purchaseOrderLinesPrimaryWhere(vendorId, divisionIds),
    ],
  }
}

export function invoiceDivisionVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.InvoiceWhereInput {
  if (divisionIds === undefined) return {}
  return {
    OR: [
      { purchaseOrderId: null },
      {
        purchaseOrder: {
          AND: [
            optionalContractVisibleWhere(vendorId, divisionIds),
            purchaseOrderLinesVisibleWhere(vendorId, divisionIds),
          ],
        },
      },
    ],
  }
}

const SQL_ALIAS = /^[A-Za-z_][A-Za-z0-9_]*$/

export function contractDivisionVisibleSql(
  alias: string,
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.Sql {
  if (!SQL_ALIAS.test(alias)) throw new Error(`Invalid SQL alias: ${alias}`)
  if (divisionIds === undefined) return Prisma.sql`TRUE`
  const ref = Prisma.raw(`"${alias}"`)
  const own =
    divisionIds.length > 0
      ? Prisma.sql` OR ${ref}."vendorDivisionId" IN (${Prisma.join(divisionIds)})`
      : Prisma.empty
  return Prisma.sql`(${ref}."vendorDivisionId" IS NULL${own} OR ${ref}."vendorId" <> ${vendorId})`
}

export function scopeContractWhereToFacility(
  base: Prisma.ContractWhereInput,
  facilityId?: string,
): Prisma.ContractWhereInput {
  if (!facilityId || facilityId === "all") return base
  return { AND: [base, { facilityId }] }
}

export function contractOwnershipWhereVendor(
  id: string,
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput {
  return { AND: [{ id }, contractsOwnedByVendor(vendorId, divisionIds)] }
}

export function pendingContractDivisionVisibleWhere(
  divisionIds: string[] | undefined,
): Prisma.PendingContractWhereInput {
  if (divisionIds === undefined) return {}
  if (divisionIds.length === 0) return { vendorDivisionId: null }
  return {
    OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: divisionIds } }],
  }
}

export function optionalContractVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): { OR?: [{ contractId: null }, { contract: Prisma.ContractWhereInput }] } {
  if (divisionIds === undefined) return {}
  return {
    OR: [{ contractId: null }, { contract: contractsOwnedByVendor(vendorId, divisionIds) }],
  }
}

export function optionalPrimaryContractVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): { OR: [{ contractId: null }, { contract: Prisma.ContractWhereInput }] } {
  return {
    OR: [{ contractId: null }, { contract: contractsPrimaryOwnedByVendor(vendorId, divisionIds) }],
  }
}
