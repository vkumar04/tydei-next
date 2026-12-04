import { UserFacingError } from "@/lib/action-result"
import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"

type Client = typeof prisma | Prisma.TransactionClient

export type VendorArtifactTable = "proforma_statement" | "payor_volume_dataset" | "dividend_proposal"

export type VendorArtifactDivisionWhere = {
  AND?: { OR: ({ vendorDivisionId: null } | { vendorDivisionId: { in: string[] } })[] }[]
}

export function vendorArtifactDivisionWhere(
  divisionIds: string[] | undefined,
): VendorArtifactDivisionWhere {
  if (divisionIds === undefined) return {}
  return {
    AND: [{ OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: divisionIds } }] }],
  }
}

export function vendorArtifactVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): { vendorId: string } & VendorArtifactDivisionWhere {
  return { vendorId, ...vendorArtifactDivisionWhere(divisionIds) }
}

export function isVendorArtifactVisible(
  divisionIds: string[] | undefined,
  rowDivisionId: string | null,
): boolean {
  if (divisionIds === undefined) return true
  return rowDivisionId === null || divisionIds.includes(rowDivisionId)
}

export function isVendorArtifactEditable(
  divisionIds: string[] | undefined,
  rowDivisionId: string | null,
): boolean {
  if (divisionIds === undefined) return true
  return rowDivisionId !== null && divisionIds.includes(rowDivisionId)
}

export const SHARED_ARTIFACT_READ_ONLY =
  "This item is shared across your whole organization. Only a user with access to every division can change or delete it."

export function assertVendorArtifactEditable(
  divisionIds: string[] | undefined,
  rowDivisionId: string | null,
): void {
  if (!isVendorArtifactEditable(divisionIds, rowDivisionId)) {
    throw new UserFacingError(SHARED_ARTIFACT_READ_ONLY)
  }
}

export function datasetUsableInDivision(
  datasetDivisionId: string | null,
  targetDivisionId: string | null,
): boolean {
  return datasetDivisionId === null || datasetDivisionId === targetDivisionId
}

export const ALL_DIVISIONS_LABEL = "All divisions"

export function vendorArtifactDivisionLabel(division: { name: string } | null | undefined): string {
  return division?.name ?? ALL_DIVISIONS_LABEL
}

export function pickVisibleArtifactPerFacilityKey<
  T extends { facilityKey: string; vendorDivisionId: string | null; updatedAt: Date },
>(rows: readonly T[], divisionIds: string[] | undefined): T[] {
  if (divisionIds === undefined || divisionIds.length >= 2) {
    const visible = rows.filter((row) => isVendorArtifactVisible(divisionIds, row.vendorDivisionId))
    const keyOrder = new Map<string, number>()
    visible.forEach((row, index) => {
      if (!keyOrder.has(row.facilityKey)) keyOrder.set(row.facilityKey, index)
    })
    const first = (row: T): number =>
      divisionIds === undefined
        ? row.vendorDivisionId === null
          ? 0
          : 1
        : row.vendorDivisionId === null
          ? 1
          : 0
    return [...visible].sort(
      (a, b) =>
        (keyOrder.get(a.facilityKey) ?? 0) - (keyOrder.get(b.facilityKey) ?? 0) ||
        first(a) - first(b) ||
        b.updatedAt.getTime() - a.updatedAt.getTime(),
    )
  }
  const rank = (row: T): number => {
    if (row.vendorDivisionId === null) return 1
    if (divisionIds.includes(row.vendorDivisionId)) return 0
    return 2
  }
  const best = new Map<string, T>()
  for (const row of rows) {
    if (!isVendorArtifactVisible(divisionIds, row.vendorDivisionId)) continue
    const current = best.get(row.facilityKey)
    if (
      !current ||
      rank(row) < rank(current) ||
      (rank(row) === rank(current) && row.updatedAt.getTime() > current.updatedAt.getTime())
    ) {
      best.set(row.facilityKey, row)
    }
  }
  return rows.filter((r) => best.get(r.facilityKey) === r)
}

const NOT_IN_DIVISION = "You are not a member of the selected division"

export function pickArtifactWriteDivision(
  divisionIds: string[] | undefined,
  requested: string | null | undefined,
): { kind: "resolved"; divisionId: string | null } | { kind: "verify"; divisionId: string } {
  const wanted = requested ?? null
  if (divisionIds === undefined) {
    return wanted === null ? { kind: "resolved", divisionId: null } : { kind: "verify", divisionId: wanted }
  }
  if (divisionIds.length === 0) {
    throw new UserFacingError(
      "You are not a member of any division, so you can't save division data. Ask an administrator to add you to a division.",
    )
  }
  if (divisionIds.length === 1) {
    if (wanted !== null && wanted !== divisionIds[0]) throw new UserFacingError(NOT_IN_DIVISION)
    return { kind: "resolved", divisionId: divisionIds[0] }
  }
  if (wanted === null) throw new UserFacingError("Choose which of your divisions this belongs to")
  if (!divisionIds.includes(wanted)) throw new UserFacingError(NOT_IN_DIVISION)
  return { kind: "resolved", divisionId: wanted }
}

export async function resolveArtifactWriteDivision(
  client: Client,
  vendorId: string,
  divisionIds: string[] | undefined,
  requested: string | null | undefined,
): Promise<string | null> {
  const pick = pickArtifactWriteDivision(divisionIds, requested)
  if (pick.kind === "resolved") return pick.divisionId
  const division = await client.vendorDivision.findFirst({
    where: { id: pick.divisionId, vendorId },
    select: { id: true },
  })
  if (!division) throw new UserFacingError("Selected division was not found for your vendor")
  return division.id
}

export function vendorArtifactLockKey(
  table: VendorArtifactTable,
  vendorId: string,
  divisionId: string | null,
  facilityKey: string,
): string {
  return `${table}:${vendorId}:${divisionId ?? ""}:${facilityKey}`
}

export async function lockVendorArtifactKey(
  tx: Prisma.TransactionClient,
  table: VendorArtifactTable,
  vendorId: string,
  divisionId: string | null,
  facilityKey: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${vendorArtifactLockKey(table, vendorId, divisionId, facilityKey)}, 0))`
}
