import { prisma } from "@/lib/db"

export type SubmissionDivisionPick =
  | { kind: "resolved"; divisionId: string | null }
  | { kind: "verify"; divisionId: string }

export function pickSubmissionDivision(
  divisionIds: string[] | undefined,
  requested: string | null | undefined,
): SubmissionDivisionPick {
  const wanted = requested ?? null
  if (divisionIds === undefined) {
    return wanted === null ? { kind: "resolved", divisionId: null } : { kind: "verify", divisionId: wanted }
  }
  if (divisionIds.length === 0) {
    if (wanted !== null) throw new Error("You are not a member of the selected division")
    return { kind: "resolved", divisionId: null }
  }
  if (divisionIds.length === 1) {
    if (wanted !== null && wanted !== divisionIds[0]) {
      throw new Error("You are not a member of the selected division")
    }
    return { kind: "resolved", divisionId: divisionIds[0] }
  }
  if (wanted === null) throw new Error("Choose which of your divisions this submission belongs to")
  if (!divisionIds.includes(wanted)) throw new Error("You are not a member of the selected division")
  return { kind: "resolved", divisionId: wanted }
}

export async function resolveSubmissionDivision(
  vendorId: string,
  divisionIds: string[] | undefined,
  requested: string | null | undefined,
): Promise<string | null> {
  const pick = pickSubmissionDivision(divisionIds, requested)
  if (pick.kind === "resolved") return pick.divisionId
  const division = await prisma.vendorDivision.findFirst({
    where: { id: pick.divisionId, vendorId },
    select: { id: true },
  })
  if (!division) throw new Error("Selected division was not found for your vendor")
  return division.id
}
