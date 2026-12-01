"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  validateRenewalNote,
  sortNotesNewestFirst,
  type RenewalNote,
} from "@/lib/renewals/renewal-notes"

export async function listRenewalNotes(
  contractId: string,
): Promise<RenewalNote[]> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  if (!contract) return []

  const rows = await prisma.renewalNote.findMany({
    where: { contractId },
    include: { author: { select: { name: true } } },
  })

  const serialized = serialize(
    rows.map((r) => ({
      id: r.id,
      contractId: r.contractId,
      note: r.note,
      authorId: r.authorId,
      authorName: r.author?.name ?? null,
      createdAt: r.createdAt,
    })),
  ) as RenewalNote[]

  const withDates: RenewalNote[] = serialized.map((n) => ({
    ...n,
    createdAt: new Date(n.createdAt as unknown as string),
  }))

  return sortNotesNewestFirst(withDates)
}

export async function listRenewalNotesForVendor(
  contractId: string,
): Promise<RenewalNote[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: { id: true },
  })
  if (!contract) return []

  const rows = await prisma.renewalNote.findMany({
    where: { contractId },
    include: { author: { select: { name: true } } },
  })

  const serialized = serialize(
    rows.map((r) => ({
      id: r.id,
      contractId: r.contractId,
      note: r.note,
      authorId: r.authorId,
      authorName: r.author?.name ?? null,
      createdAt: r.createdAt,
    })),
  ) as RenewalNote[]

  const withDates: RenewalNote[] = serialized.map((n) => ({
    ...n,
    createdAt: new Date(n.createdAt as unknown as string),
  }))

  return sortNotesNewestFirst(withDates)
}

export async function createRenewalNote(input: {
  contractId: string
  note: string
}): Promise<RenewalNote> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const validated = validateRenewalNote(input)

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(validated.contractId, facility.id),
    select: { id: true },
  })
  if (!contract) {
    throw new Error("Contract not found")
  }

  const created = await prisma.renewalNote.create({
    data: {
      contractId: validated.contractId,
      note: validated.note,
      authorId: user.id,
    },
  })

  await logAudit({
    userId: user.id,
    action: "renewal.note_created",
    entityType: "renewal_note",
    entityId: created.id,
    metadata: {
      contractId: validated.contractId,
      noteLength: validated.note.length,
    },
  })

  return serialize({
    id: created.id,
    contractId: created.contractId,
    note: created.note,
    authorId: created.authorId,
    createdAt: created.createdAt,
  }) as RenewalNote
}

export async function deleteRenewalNote(id: string): Promise<void> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const note = await prisma.renewalNote.findFirst({
    where: { id, contract: contractsOwnedByFacility(facility.id) },
    select: {
      id: true,
      contractId: true,
      authorId: true,
    },
  })
  if (!note) {
    throw new Error("Renewal note not found")
  }

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(note.contractId, facility.id),
    select: { id: true },
  })
  if (!contract) {
    throw new Error("Renewal note not found")
  }

  if (note.authorId !== user.id) {
    throw new Error("Only the note's author can delete it")
  }

  await prisma.renewalNote.delete({ where: { id: note.id } })

  await logAudit({
    userId: user.id,
    action: "renewal.note_deleted",
    entityType: "renewal_note",
    entityId: note.id,
    metadata: {
      contractId: note.contractId,
    },
  })
}
