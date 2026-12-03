import type { Prisma } from "@/lib/generated/prisma/client"

export function vendorCogScopedByDivisions(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.VendorCogRecordWhereInput {
  if (divisionIds === undefined) return { vendorId }
  return { vendorId, vendorDivisionId: { in: divisionIds } }
}

export const UNRESTRICTED_VENDOR_DIVISIONS: string[] | undefined = undefined
