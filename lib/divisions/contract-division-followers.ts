import { Prisma } from "@/lib/generated/prisma/client"
import { pendingContractDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"

export async function moveContractDivisionFollowers(
  tx: Prisma.TransactionClient,
  input: {
    vendorId: string
    contractId: string
    divisionIds: string[] | undefined
    targetDivisionId: string | null
  },
): Promise<{ submissionIds: string[]; alertIds: string[] }> {
  const { vendorId, contractId, divisionIds, targetDivisionId } = input
  const submissions = await tx.pendingContract.findMany({
    where: {
      AND: [
        { vendorId },
        { approvedContractId: contractId },
        pendingContractDivisionVisibleWhere(divisionIds),
      ],
    },
    select: { id: true },
  })
  const submissionIds = submissions.map((s) => s.id)
  if (submissionIds.length === 0) return { submissionIds, alertIds: [] }

  await tx.pendingContract.updateMany({
    where: { vendorId, id: { in: submissionIds } },
    data: { vendorDivisionId: targetDivisionId },
  })

  const alerts = await tx.alert.findMany({
    where: {
      vendorId,
      portalType: "vendor",
      alertType: "submission_decision",
      OR: submissionIds.map((id) => ({
        metadata: { path: ["pending_contract_id"], equals: id },
      })),
    },
    select: { id: true, metadata: true },
  })
  for (const alert of alerts) {
    const metadata =
      alert.metadata !== null && typeof alert.metadata === "object" && !Array.isArray(alert.metadata)
        ? alert.metadata
        : {}
    await tx.alert.updateMany({
      where: { id: alert.id, vendorId },
      data: {
        metadata: { ...metadata, vendor_division_id: targetDivisionId } as Prisma.InputJsonObject,
      },
    })
  }
  return { submissionIds, alertIds: alerts.map((a) => a.id) }
}
