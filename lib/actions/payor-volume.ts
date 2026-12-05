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
import {
  parsePayorVolumeRows,
  type PayorProcedureGroup,
  type PayorVolumeDatasetView,
} from "@/lib/payor-volume/parse-payor-volume-rows"
import {
  ingestPayorVolumeMetaSchema,
  payorProcedureGroupsSchema,
  type IngestPayorVolumeMeta,
} from "@/lib/validators/dividend-proposals"

const MAX_ROWS = 50_000
const MAX_GROUPS = 500

function toView(row: {
  id: string
  vendorDivisionId: string | null
  facilityKey: string
  facilityId: string | null
  facilityLabel: string
  fileName: string
  periods: unknown
  groups: unknown
  totalAnnualizedVolume: number
  updatedAt: Date
  vendorDivision?: { name: string } | null
}, canDelete: boolean): PayorVolumeDatasetView {
  return {
    id: row.id,
    vendorDivisionId: row.vendorDivisionId,
    divisionLabel: vendorArtifactDivisionLabel(row.vendorDivision),
    canDelete,
    facilityKey: row.facilityKey,
    facilityLabel: row.facilityLabel,
    connected: row.facilityId !== null,
    fileName: row.fileName,
    periods: (row.periods as string[]) ?? [],
    groups: (row.groups as PayorProcedureGroup[]) ?? [],
    totalAnnualizedVolume: row.totalAnnualizedVolume,
    uploadedAt: row.updatedAt.toISOString(),
  }
}

export async function listPayorVolumeDatasets(): Promise<PayorVolumeDatasetView[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const rows = await prisma.payorVolumeDataset.findMany({
    where: vendorArtifactVisibleWhere(vendor.id, divisionIds),
    include: { vendorDivision: { select: { name: true } } },
    orderBy: { facilityLabel: "asc" },
  })
  return serialize(
    pickVisibleArtifactPerFacilityKey(rows, divisionIds).map((row) =>
      toView(row, isVendorArtifactEditable(divisionIds, row.vendorDivisionId)),
    ),
  ) as PayorVolumeDatasetView[]
}

export interface IngestPayorVolumeResult {
  vendorDivisionId: string | null
  facilityKey: string
  facilityLabel: string
  groupCount: number
  totalAnnualizedVolume: number
}

export async function ingestPayorVolumeRows(
  rows: Record<string, string>[],
  meta: IngestPayorVolumeMeta,
): Promise<IngestPayorVolumeResult> {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const parsedMeta = ingestPayorVolumeMetaSchema.parse(meta)
  const vendorDivisionId = await resolveArtifactWriteDivision(
    prisma,
    vendor.id,
    divisionIds,
    parsedMeta.vendorDivisionId,
  )

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new ImportValidationError("The file contains no data rows")
  }
  if (rows.length > MAX_ROWS) {
    throw new ImportValidationError(
      `The file has ${rows.length.toLocaleString()} rows; max is ${MAX_ROWS.toLocaleString()}`,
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

  const parsed = parsePayorVolumeRows(rows)
  if (parsed.groups.length === 0) {
    throw new ImportValidationError(
      "No procedure groups found. Expected columns: Procedure Group, Year, Quarter, Volume.",
    )
  }
  if (parsed.groups.length > MAX_GROUPS) {
    throw new ImportValidationError(
      `The file has ${parsed.groups.length} procedure groups; max is ${MAX_GROUPS}`,
    )
  }

  const validGroups = payorProcedureGroupsSchema.safeParse(parsed.groups)
  if (!validGroups.success) {
    throw new ImportValidationError(
      "The file contains out-of-range values (volumes must be non-negative numbers).",
    )
  }

  try {
    const groupsJson = validGroups.data as unknown as Prisma.InputJsonValue
    const saved = await prisma.$transaction(async (tx) => {
      await lockVendorArtifactKey(tx, "payor_volume_dataset", vendor.id, vendorDivisionId, facilityKey)
      const existing = await tx.payorVolumeDataset.findFirst({
        where: { vendorId: vendor.id, vendorDivisionId, facilityKey },
        select: { id: true },
      })
      const data = {
        facilityId,
        facilityLabel,
        fileName: parsedMeta.fileName,
        periods: parsed.periods,
        groups: groupsJson,
        totalAnnualizedVolume: parsed.totalAnnualizedVolume,
        uploadedBy: user.id,
      }
      if (existing) {
        return tx.payorVolumeDataset.update({
          where: { id: existing.id, vendorId: vendor.id, vendorDivisionId },
          data,
        })
      }
      return tx.payorVolumeDataset.create({
        data: { ...data, vendorId: vendor.id, vendorDivisionId, facilityKey },
      })
    })
    return {
      vendorDivisionId: saved.vendorDivisionId,
      facilityKey: saved.facilityKey,
      facilityLabel: saved.facilityLabel,
      groupCount: parsed.groups.length,
      totalAnnualizedVolume: parsed.totalAnnualizedVolume,
    }
  } catch (err) {
    console.error("[ingestPayorVolumeRows]", err, { vendorId: vendor.id })
    throw new Error("Failed to save the payor volume dataset")
  }
}

export async function deletePayorVolumeDataset(
  id: string,
): Promise<void | ActionFailure> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    const existing = await prisma.payorVolumeDataset.findFirst({
      where: { id, vendorId: vendor.id, ...vendorArtifactDivisionWhere(divisionIds) },
      select: { id: true, vendorDivisionId: true },
    })
    if (!existing) return
    assertVendorArtifactEditable(divisionIds, existing.vendorDivisionId)
    await prisma.payorVolumeDataset.delete({
      where: { id: existing.id, vendorId: vendor.id },
    })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[deletePayorVolumeDataset]", err, "Failed to delete the payor volume dataset", {
      vendorId: vendor.id,
    })
  }
}
