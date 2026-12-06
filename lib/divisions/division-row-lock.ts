import type { Prisma } from "@/lib/generated/prisma/client"

export async function lockVendorDivisionRows(
  tx: Prisma.TransactionClient,
  vendorId: string,
  divisionIds: string[],
  mode: "share" | "update",
): Promise<void> {
  for (const id of [...new Set(divisionIds)].sort()) {
    if (mode === "update") {
      await tx.$executeRaw`SELECT 1 FROM "vendor_division" WHERE "id" = ${id} AND "vendorId" = ${vendorId} FOR UPDATE`
    } else {
      await tx.$executeRaw`SELECT 1 FROM "vendor_division" WHERE "id" = ${id} AND "vendorId" = ${vendorId} FOR SHARE`
    }
  }
}
