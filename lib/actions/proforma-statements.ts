"use server"

import { unstable_rethrow } from "next/navigation"
import { prisma } from "@/lib/db"
import { ImportValidationError } from "@/lib/imports/import-validation-error"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { failAction, type ActionFailure } from "@/lib/action-result"
import {
  assertVendorArtifactEditable,
  lockVendorArtifactKey,
  isVendorArtifactEditable,
  pickVisibleArtifactPerFacilityKey,
  resolveArtifactWriteDivision,
  vendorArtifactDivisionLabel,
  vendorArtifactDivisionWhere,
  vendorArtifactVisibleWhere,
} from "@/lib/divisions/vendor-artifact-scope"
import { serialize } from "@/lib/serialize"
import { vendorRelatedFacilityWhere } from "@/lib/vendors/related-facilities"
import { parseProformaMatrix } from "@/lib/proforma/parse-proforma-rows"
import {
  proformaLineItemsSchema,
  ingestProformaMetaSchema,
  type IngestProformaMeta,
} from "@/lib/validators/dividend-proposals"
import type { ProformaLineItems } from "@/lib/financial-analysis/proforma-pnl"

const MAX_MATRIX_ROWS = 5_000

export interface ProformaStatementView {
  id: string
  vendorDivisionId: string | null
  divisionLabel: string
  canDelete: boolean
  facilityKey: string
  facilityLabel: string
  connected: boolean
  fileName: string
  lineItems: ProformaLineItems
  matchedFields: string[]
  uploadedAt: string
}

export async function listProformaStatements(): Promise<ProformaStatementView[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const rows = await prisma.proformaStatement.findMany({
    where: vendorArtifactVisibleWhere(vendor.id, divisionIds),
    include: { vendorDivision: { select: { name: true } } },
    orderBy: { facilityLabel: "asc" },
  })
  return serialize(
    pickVisibleArtifactPerFacilityKey(rows, divisionIds).flatMap((row) => {
      const parsed = proformaLineItemsSchema.safeParse(row.lineItems)
      if (!parsed.success) {
        console.error("[listProformaStatements] stale lineItems shape", {
          vendorId: vendor.id,
          statementId: row.id,
        })
        return []
      }
      return [
        {
          id: row.id,
          vendorDivisionId: row.vendorDivisionId,
          divisionLabel: vendorArtifactDivisionLabel(row.vendorDivision),
          canDelete: isVendorArtifactEditable(divisionIds, row.vendorDivisionId),
          facilityKey: row.facilityKey,
          facilityLabel: row.facilityLabel,
          connected: row.facilityId !== null,
          fileName: row.fileName,
          lineItems: parsed.data,
          matchedFields: (row.matchedFields as string[]) ?? [],
          uploadedAt: row.updatedAt.toISOString(),
        },
      ]
    }),
  )
}

export interface IngestProformaResult {
  id: string
  vendorDivisionId: string | null
  canDelete: boolean
  facilityKey: string
  facilityLabel: string
  matchedCount: number
  unmatchedLabels: string[]
  lineItems: ProformaLineItems
}

export async function ingestProformaMatrix(
  matrix: string[][],
  meta: IngestProformaMeta,
): Promise<IngestProformaResult> {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const parsedMeta = ingestProformaMetaSchema.parse(meta)
  const vendorDivisionId = await resolveArtifactWriteDivision(
    prisma,
    vendor.id,
    divisionIds,
    parsedMeta.vendorDivisionId,
  )

  if (!Array.isArray(matrix) || matrix.length === 0) {
    throw new ImportValidationError("The file contains no rows")
  }
  if (matrix.length > MAX_MATRIX_ROWS) {
    throw new ImportValidationError(
      `The file has ${matrix.length.toLocaleString()} rows; a P&L statement should be well under ${MAX_MATRIX_ROWS.toLocaleString()}`,
    )
  }

  let facilityId: string | null = null
  let facilityKey: string
  let facilityLabel: string
  if (parsedMeta.facilityId) {
    const facility = await prisma.facility.findFirst({
      where: {
        id: parsedMeta.facilityId,
        status: "active",
        ...vendorRelatedFacilityWhere(vendor.id),
      },
      select: { id: true, name: true },
    })
    if (!facility) throw new ImportValidationError("Facility not found")
    facilityId = facility.id
    facilityKey = `facility:${facility.id}`
    facilityLabel = facility.name
  } else {
    const name = (parsedMeta.adhocName ?? "").trim()
    facilityKey = `adhoc:${name.toLowerCase()}`
    facilityLabel = name
  }

  const parsed = parseProformaMatrix(matrix)
  const MIN_MATCHED = 5
  const required = [
    ["standardBillingRevenue", "standard billing revenue"],
    ["medicalSupplies", "medical supplies"],
  ] as const satisfies readonly (readonly [keyof typeof parsed.lineItems, string])[]
  const missing = required.filter(([f]) => !parsed.matchedFields.includes(f)).map(([, label]) => label)
  if (parsed.matchedFields.length < MIN_MATCHED || missing.length > 0) {
    throw new ImportValidationError(
      `Only ${parsed.matchedFields.length} P&L line${parsed.matchedFields.length === 1 ? "" : "s"} were recognized${
        missing.length > 0 ? ` (missing ${missing.join(", ")})` : ""
      }. The file should have one row per line item, with the label in one column and the amount in another — e.g. "Medical supplies and services | 12,316,248".`,
    )
  }

  const validLineItems = proformaLineItemsSchema.safeParse(parsed.lineItems)
  if (!validLineItems.success) {
    throw new ImportValidationError(
      "The statement contains out-of-range amounts. Check for values that are not plain numbers.",
    )
  }

  try {
    const lineItemsJson = validLineItems.data as unknown as Prisma.InputJsonValue
    const saved = await prisma.$transaction(async (tx) => {
      await lockVendorArtifactKey(tx, "proforma_statement", vendor.id, vendorDivisionId, facilityKey)
      const existing = await tx.proformaStatement.findFirst({
        where: { vendorId: vendor.id, vendorDivisionId, facilityKey },
        select: { id: true },
      })
      const data = {
        facilityId,
        facilityLabel,
        fileName: parsedMeta.fileName,
        lineItems: lineItemsJson,
        matchedFields: parsed.matchedFields,
        uploadedBy: user.id,
      }
      if (existing) {
        return tx.proformaStatement.update({
          where: { id: existing.id, vendorId: vendor.id, vendorDivisionId },
          data,
        })
      }
      return tx.proformaStatement.create({
        data: { ...data, vendorId: vendor.id, vendorDivisionId, facilityKey },
      })
    })
    return {
      id: saved.id,
      vendorDivisionId: saved.vendorDivisionId,
      canDelete: isVendorArtifactEditable(divisionIds, saved.vendorDivisionId),
      facilityKey: saved.facilityKey,
      facilityLabel: saved.facilityLabel,
      matchedCount: parsed.matchedFields.length,
      unmatchedLabels: parsed.unmatchedLabels.slice(0, 20),
      lineItems: validLineItems.data,
    }
  } catch (err) {
    console.error("[ingestProformaMatrix]", err, { vendorId: vendor.id })
    throw new Error("Failed to save the P&L statement")
  }
}

export async function deleteProformaStatement(
  id: string,
): Promise<void | ActionFailure> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    const existing = await prisma.proformaStatement.findFirst({
      where: { id, vendorId: vendor.id, ...vendorArtifactDivisionWhere(divisionIds) },
      select: { id: true, vendorDivisionId: true },
    })
    if (!existing) return
    assertVendorArtifactEditable(divisionIds, existing.vendorDivisionId)
    await prisma.proformaStatement.delete({
      where: { id: existing.id, vendorId: vendor.id },
    })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[deleteProformaStatement]", err, "Failed to delete the P&L statement", {
      vendorId: vendor.id,
    })
  }
}
