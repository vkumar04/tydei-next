"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  splitTextIntoPages,
  normalizePageText,
} from "@/lib/ai/text-extraction"
import { searchIndexedDocuments, type IndexedPage } from "@/lib/ai/document-search"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"

export async function indexContractDocument(input: {
  documentId: string
  rawText: string
}) {
  const session = await requireFacility()
  const { facility } = session
  await requireCanMutate()

  const document = await prisma.contractDocument.findFirst({
    where: {
      id: input.documentId,
      contract: { is: contractsOwnedByFacility(facility.id) },
    },
    select: { id: true },
  })
  if (!document) {
    throw new Error("Document not found")
  }

  await prisma.contractDocument.update({
    where: { id: input.documentId },
    data: { indexStatus: "processing" },
  })

  try {
    const rawPages = splitTextIntoPages(input.rawText)
    const normalized = normalizePageText(rawPages)

    await prisma.contractDocumentPage.deleteMany({
      where: { documentId: input.documentId },
    })

    if (normalized.length > 0) {
      await prisma.contractDocumentPage.createMany({
        data: normalized.map((p) => ({
          documentId: input.documentId,
          pageNumber: p.pageNumber,
          text: p.text,
        })),
      })
    }

    await prisma.contractDocument.update({
      where: { id: input.documentId },
      data: {
        indexStatus: "indexed",
        indexedAt: new Date(),
      },
    })

    await logAudit({
      userId: session.user.id,
      action: "ai.document_indexed",
      entityType: "contract_document",
      entityId: input.documentId,
      metadata: {
        pageCount: normalized.length,
        facilityId: facility.id,
      },
    })

    return { pageCount: normalized.length, status: "indexed" as const }
  } catch (err) {
    await prisma.contractDocument.update({
      where: { id: input.documentId },
      data: { indexStatus: "failed" },
    })
    throw err
  }
}

export async function searchFacilityDocuments(input: {
  query: string
  vendorFilter?: string | null
  documentTypeFilter?: string | null
  limit?: number
}) {
  const { facility } = await requireFacility()

  const pages = await prisma.contractDocumentPage.findMany({
    where: {
      document: {
        contract: {
          OR: [
            { facilityId: facility.id },
            { contractFacilities: { some: { facilityId: facility.id } } },
          ],
        },
      },
    },
    omit: { embedding: true },
    include: {
      document: {
        select: {
          id: true,
          name: true,
          type: true,
          contract: { select: { vendor: { select: { name: true } } } },
        },
      },
    },
  })

  const indexedPages: IndexedPage[] = pages.map((p) => ({
    documentId: p.documentId,
    pageNumber: p.pageNumber,
    text: p.text,
    vendor: p.document.contract.vendor.name,
    documentType: p.document.type,
  }))

  const hits = searchIndexedDocuments(indexedPages, input.query, {
    vendorFilter: input.vendorFilter ?? undefined,
    documentTypeFilter: input.documentTypeFilter ?? undefined,
    limit: input.limit,
  })

  return serialize(hits)
}
