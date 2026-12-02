export type LastActionSource =
  | {
      kind: "pending"
      reviewedAt: string | Date | null | undefined
      submittedAt: string | Date
    }
  | {
      kind: "contract"
      updatedAt: string | Date
    }

export function resolveLastActionAt(row: LastActionSource): Date {
  const raw =
    row.kind === "pending" ? (row.reviewedAt ?? row.submittedAt) : row.updatedAt
  return raw instanceof Date ? raw : new Date(raw)
}
