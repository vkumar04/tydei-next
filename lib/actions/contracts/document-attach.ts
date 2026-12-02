"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { logAudit } from "@/lib/audit"
import { deleteFile as deleteObjectFromStorage } from "@/lib/storage"
import { keyBelongsToTenant } from "@/lib/uploads/key-policy"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"

export async function createContractDocument(input: {
  contractId: string
  name: string
  type?: string
  url?: string
}) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  if (input.url && /^[a-z][a-z0-9+.-]*:/i.test(input.url)) {
    throw new Error("Document url must be a storage key, not a URL")
  }
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  if (input.url) {
    const alreadyOnContract = await prisma.contractDocument.findFirst({
      where: { contractId: input.contractId, url: input.url },
      select: { id: true },
    })
    if (!alreadyOnContract && !keyBelongsToTenant(input.url, [facility.id, user.id])) {
      throw new Error(
        "Attached document key was not uploaded by this account — re-upload the file and try again.",
      )
    }
  }
  return prisma.contractDocument.create({
    data: {
      contractId: input.contractId,
      name: input.name,
      type: (input.type as any) ?? "main",
      url: input.url,
    },
  })
}

export async function createContractDocumentSafe(input: {
  contractId: string
  name: string
  type?: string
  url?: string
}): Promise<SafeResult<Awaited<ReturnType<typeof createContractDocument>>>> {
  return toSafeResult(
    "createContractDocument",
    { contractId: input.contractId, name: input.name },
    () => createContractDocument(input),
  )
}

export async function deleteContractDocument(id: string) {
  const session = await requireFacility()
  const { facility } = session
  await requireCanMutate()

  // auth-scope-scanner-skip: read-only identity probe; the ownership decision is the explicit `owned` comparison below, which throws before the delete.
  const doc = await prisma.contractDocument.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      contractId: true,
      url: true,
      contract: {
        select: {
          facilityId: true,
          contractFacilities: { select: { facilityId: true } },
        },
      },
    },
  })
  const owned =
    doc.contract.facilityId === facility.id ||
    doc.contract.contractFacilities.some((cf) => cf.facilityId === facility.id)
  if (!owned) {
    throw new Error("Not authorized to delete this document")
  }

  // auth-scope-scanner-skip: unreachable unless the `owned` check above passed, which proves the document's contract belongs to this facility.
  await prisma.contractDocument.delete({ where: { id } })

  if (doc.url && !/^[a-z][a-z0-9+.-]*:/i.test(doc.url)) {
    try {
      const [otherRefs, pendingRefs] = await Promise.all([
        prisma.contractDocument.count({ where: { url: doc.url } }),
        prisma.pendingContract.count({
          where: { documents: { array_contains: [{ url: doc.url }] } },
        }),
      ])
      if (otherRefs === 0 && pendingRefs === 0) {
        await deleteObjectFromStorage(doc.url)
      }
    } catch (err) {
      console.error("[deleteContractDocument] S3 cleanup failed", err, {
        contractId: doc.contractId,
        key: doc.url,
      })
    }
  }

  await logAudit({
    userId: session.user.id,
    action: "contract_document.deleted",
    entityType: "contractDocument",
    entityId: id,
    metadata: { contractId: doc.contractId },
  })
}
