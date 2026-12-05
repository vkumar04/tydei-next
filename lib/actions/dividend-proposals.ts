"use server"

import { unstable_rethrow } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { failAction, UserFacingError, type ActionFailure } from "@/lib/action-result"
import {
  assertVendorArtifactEditable,
  datasetUsableInDivision,
  isVendorArtifactEditable,
  resolveArtifactWriteDivision,
  vendorArtifactDivisionLabel,
  vendorArtifactDivisionWhere,
  vendorArtifactVisibleWhere,
} from "@/lib/divisions/vendor-artifact-scope"
import { serialize } from "@/lib/serialize"
import {
  saveDividendProposalSchema,
  dividendProposalPayloadSchema,
  type DividendProposalPayload,
  type SaveDividendProposalInput,
} from "@/lib/validators/dividend-proposals"
import type { DividendVerdict } from "@/lib/financial-analysis/proforma-pnl"
import { resolveDividendProposalSummary } from "@/lib/financial-analysis/dividend-proposal-summary"

export interface DividendProposalListItem {
  id: string
  vendorDivisionId: string | null
  divisionLabel: string
  canDelete: boolean
  name: string
  facilityKey: string | null
  facilityLabel: string
  verdict: DividendVerdict | null
  annualDividendImpact: number | null
  netPresentValue: number | null
  paybackYears: number | null
  noiImpact: number | null
  recomputed: boolean
  createdAt: string
  updatedAt: string
}

export interface SavedDividendProposal extends DividendProposalListItem {
  payload: DividendProposalPayload
}

const DIVISION_NAME = { select: { name: true } } as const

const LIST_SELECT = {
  id: true,
  vendorDivisionId: true,
  vendorDivision: DIVISION_NAME,
  name: true,
  facilityKey: true,
  facilityLabel: true,
  payload: true,
  createdAt: true,
  updatedAt: true,
} as const

type ListRow = {
  id: string
  vendorDivisionId: string | null
  vendorDivision?: { name: string } | null
  name: string
  facilityKey: string | null
  facilityLabel: string
  payload: unknown
  createdAt: Date
  updatedAt: Date
}

function toListItem(row: ListRow, divisionIds: string[] | undefined): DividendProposalListItem {
  const summary = resolveDividendProposalSummary(row.payload)
  return {
    id: row.id,
    vendorDivisionId: row.vendorDivisionId,
    divisionLabel: vendorArtifactDivisionLabel(row.vendorDivision),
    canDelete: isVendorArtifactEditable(divisionIds, row.vendorDivisionId),
    name: row.name,
    facilityKey: row.facilityKey,
    facilityLabel: row.facilityLabel,
    verdict: summary?.verdict ?? null,
    annualDividendImpact: summary?.annualDividendImpact ?? null,
    netPresentValue: summary?.netPresentValue ?? null,
    paybackYears: summary?.paybackYears ?? null,
    noiImpact: summary?.noiImpact ?? null,
    recomputed: summary !== null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function listDividendProposals(): Promise<DividendProposalListItem[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const rows = await prisma.dividendProposal.findMany({
    where: vendorArtifactVisibleWhere(vendor.id, divisionIds),
    select: LIST_SELECT,
    orderBy: { updatedAt: "desc" },
  })
  return serialize(rows.map((row) => toListItem(row, divisionIds)))
}

export async function getDividendProposal(
  id: string,
): Promise<SavedDividendProposal | null> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const row = await prisma.dividendProposal.findFirst({
    where: { id, vendorId: vendor.id, ...vendorArtifactDivisionWhere(divisionIds) },
    include: { vendorDivision: DIVISION_NAME },
  })
  if (!row) return null
  const payload = dividendProposalPayloadSchema.safeParse(row.payload)
  if (!payload.success) {
    console.error("[getDividendProposal] stale payload shape", {
      vendorId: vendor.id,
      proposalId: id,
    })
    return null
  }
  return serialize({ ...toListItem(row, divisionIds), payload: payload.data })
}

const SOURCE_UNAVAILABLE =
  "A facility dataset this proposal was built from is no longer available. Reload the page and try again."
const COPY_SOURCE_UNAVAILABLE =
  "The proposal you are copying is no longer available. Reload the page and try again."
const COPY_STAYS_IN_DIVISION =
  "A copy of a division's proposal stays in that division. Save it in the same division as the proposal you opened."
const SOURCE_OTHER_DIVISION =
  "This proposal uses a facility dataset that belongs to a different division, so it can't be saved here. Save it in the dataset's division instead."

async function loadProposalSources(
  vendorId: string,
  divisionIds: string[] | undefined,
  input: { proformaStatementId?: string | null; payorVolumeDatasetId?: string | null },
): Promise<{ vendorDivisionId: string | null }[]> {
  const sources: { vendorDivisionId: string | null }[] = []
  if (input.proformaStatementId) {
    const statement = await prisma.proformaStatement.findFirst({
      where: { id: input.proformaStatementId, vendorId, ...vendorArtifactDivisionWhere(divisionIds) },
      select: { vendorDivisionId: true },
    })
    if (!statement) throw new UserFacingError(SOURCE_UNAVAILABLE)
    sources.push(statement)
  }
  if (input.payorVolumeDatasetId) {
    const dataset = await prisma.payorVolumeDataset.findFirst({
      where: { id: input.payorVolumeDatasetId, vendorId, ...vendorArtifactDivisionWhere(divisionIds) },
      select: { vendorDivisionId: true },
    })
    if (!dataset) throw new UserFacingError(SOURCE_UNAVAILABLE)
    sources.push(dataset)
  }
  return sources
}

export async function saveDividendProposal(
  input: SaveDividendProposalInput,
): Promise<DividendProposalListItem | ActionFailure> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    const parsed = saveDividendProposalSchema.parse(input)
    const summary = resolveDividendProposalSummary(parsed.payload)
    if (!summary) throw new UserFacingError("Invalid proposal payload")

    const sources = await loadProposalSources(vendor.id, divisionIds, parsed)

    const data = {
      name: parsed.name,
      facilityKey: parsed.facilityKey,
      facilityLabel: parsed.facilityLabel,
      verdict: summary.verdict,
      annualDividendImpact: summary.annualDividendImpact,
      netPresentValue: summary.netPresentValue,
      paybackYears: summary.paybackYears,
      noiImpact: summary.noiImpact,
      payload: parsed.payload,
    }

    if (parsed.id) {
      const existing = await prisma.dividendProposal.findFirst({
        where: { id: parsed.id, vendorId: vendor.id, ...vendorArtifactDivisionWhere(divisionIds) },
        select: { id: true, vendorDivisionId: true },
      })
      if (!existing) throw new UserFacingError("Proposal not found")
      assertVendorArtifactEditable(divisionIds, existing.vendorDivisionId)
      if (sources.some((src) => !datasetUsableInDivision(src.vendorDivisionId, existing.vendorDivisionId))) {
        throw new UserFacingError(SOURCE_OTHER_DIVISION)
      }
      const updated = await prisma.dividendProposal.update({
        where: { id: existing.id, vendorId: vendor.id },
        data,
        select: LIST_SELECT,
      })
      return serialize(toListItem(updated, divisionIds))
    }

    const inferred = sources.find((src) => src.vendorDivisionId !== null)?.vendorDivisionId ?? null
    let requested = parsed.vendorDivisionId !== undefined ? parsed.vendorDivisionId : inferred
    if (parsed.copiedFromProposalId) {
      const origin = await prisma.dividendProposal.findFirst({
        where: {
          id: parsed.copiedFromProposalId,
          vendorId: vendor.id,
          ...vendorArtifactDivisionWhere(divisionIds),
        },
        select: { vendorDivisionId: true },
      })
      if (!origin) throw new UserFacingError(COPY_SOURCE_UNAVAILABLE)
      if (origin.vendorDivisionId !== null) {
        if (parsed.vendorDivisionId !== undefined && parsed.vendorDivisionId !== origin.vendorDivisionId) {
          throw new UserFacingError(COPY_STAYS_IN_DIVISION)
        }
        requested = origin.vendorDivisionId
      }
    }
    const vendorDivisionId = await resolveArtifactWriteDivision(
      prisma,
      vendor.id,
      divisionIds,
      requested,
    )
    if (sources.some((src) => !datasetUsableInDivision(src.vendorDivisionId, vendorDivisionId))) {
      throw new UserFacingError(SOURCE_OTHER_DIVISION)
    }

    const created = await prisma.dividendProposal.create({
      data: { ...data, vendorId: vendor.id, vendorDivisionId },
      select: LIST_SELECT,
    })
    return serialize(toListItem(created, divisionIds))
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[saveDividendProposal]", err, "Failed to save the dividend proposal", {
      vendorId: vendor.id,
    })
  }
}

export async function deleteDividendProposal(id: string): Promise<void | ActionFailure> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    const existing = await prisma.dividendProposal.findFirst({
      where: { id, vendorId: vendor.id, ...vendorArtifactDivisionWhere(divisionIds) },
      select: { id: true, vendorDivisionId: true },
    })
    if (!existing) return
    assertVendorArtifactEditable(divisionIds, existing.vendorDivisionId)
    await prisma.dividendProposal.delete({
      where: { id: existing.id, vendorId: vendor.id },
    })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[deleteDividendProposal]", err, "Failed to delete the dividend proposal", {
      vendorId: vendor.id,
    })
  }
}
