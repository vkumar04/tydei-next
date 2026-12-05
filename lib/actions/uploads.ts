"use server"

import { unstable_rethrow } from "next/navigation"
import { requireAuth } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  contractsPrimaryOwnedByVendor,
  pendingContractDivisionVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import { facilityVisiblePendingContractWhere } from "@/lib/contracts/pending-facility-visibility"
import { uploadRequestSchema, type UploadRequest } from "@/lib/validators/uploads"
import type { SafeResult } from "@/lib/actions/safe-result"
import { failAction, UserFacingError } from "@/lib/action-result"
import { generatePresignedUploadUrl, generatePresignedDownloadUrl, deleteObject } from "@/lib/s3"

async function resolveCallerTenant(
  userId: string,
): Promise<{ facilityId?: string; vendorId?: string }> {
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(userId),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  return {
    facilityId: member?.organization?.facility?.id,
    vendorId: member?.organization?.vendor?.id,
  }
}

async function assertKeyVisibleToUser(key: string): Promise<void> {
  const session = await requireAuth()
  const { facilityId, vendorId } = await resolveCallerTenant(session.user.id)
  const divisionIds =
    !facilityId && vendorId
      ? await callerVendorDivisionIds(session.user.id, vendorId)
      : undefined

  const doc = await prisma.contractDocument.findFirst({
    where: {
      url: key,
      ...(facilityId
        ? { contract: contractsOwnedByFacility(facilityId) }
        : vendorId
          ? { contract: contractsPrimaryOwnedByVendor(vendorId, divisionIds) }
          : { id: "__none__" }),
    },
    select: { id: true },
  })
  if (doc) return

  const pendingRows = await prisma.pendingContract.findMany({
    where: facilityId
      ? facilityVisiblePendingContractWhere(facilityId)
      : vendorId
        ? { AND: [{ vendorId }, pendingContractDivisionVisibleWhere(divisionIds)] }
        : { id: "__none__" },
    select: { documents: true },
  })
  for (const row of pendingRows) {
    const docs = row.documents
    if (!Array.isArray(docs)) continue
    for (const d of docs) {
      if (d === null || typeof d !== "object") continue
      const r = d as { url?: unknown; key?: unknown }
      if (r.url === key || r.key === key) return
    }
  }

  throw new UserFacingError("File not found or not accessible")
}

const ALLOWED_CONTENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
  "image/webp",
]

export async function getUploadUrl(input: UploadRequest) {
  const session = await requireAuth()
  await requireCanMutate()
  const data = uploadRequestSchema.parse(input)

  if (!ALLOWED_CONTENT_TYPES.includes(data.contentType)) {
    throw new Error("File type not allowed")
  }

  const { facilityId, vendorId } = await resolveCallerTenant(session.user.id)
  const tenantSegment = facilityId ?? vendorId ?? session.user.id
  const safeName = data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")
  const key = `${data.folder}/${tenantSegment}/${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}-${safeName}`
  const uploadUrl = await generatePresignedUploadUrl(key, data.contentType, data.size)
  const publicUrl = key

  return { uploadUrl, key, publicUrl }
}

export async function getDownloadUrl(key: string, downloadName?: string) {
  await assertKeyVisibleToUser(key)
  return generatePresignedDownloadUrl(key, downloadName)
}

export async function getDownloadUrlSafe(
  key: string,
  downloadName?: string,
): Promise<SafeResult<string>> {
  try {
    return { ok: true, data: await getDownloadUrl(key, downloadName) }
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[getDownloadUrl]", err, "The file could not be downloaded. Try again.", {
      key,
    })
  }
}

export async function deleteFile(key: string) {
  await requireCanMutate()
  await assertKeyVisibleToUser(key)
  await deleteObject(key)
}
