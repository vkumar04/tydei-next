import type { Prisma } from "@/lib/generated/prisma/client"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

export const ALERT_STATUS_FILTERS = ["open", "resolved", "dismissed", "all"] as const

export type AlertStatusFilter = (typeof ALERT_STATUS_FILTERS)[number]

export const ALERT_SEARCH_MAX_LENGTH = 200

export function alertStatusFilterWhere(
  filter: AlertStatusFilter,
): Prisma.AlertWhereInput | null {
  switch (filter) {
    case "open":
      return { status: { in: ["new_alert", "read"] } }
    case "resolved":
      return { status: "resolved" }
    case "dismissed":
      return { status: "dismissed" }
    case "all":
      return null
  }
}

export function alertSearchWhere(
  search: string | undefined,
): Prisma.AlertWhereInput | null {
  const q = search?.trim().slice(0, ALERT_SEARCH_MAX_LENGTH) ?? ""
  if (q.length === 0) return null
  const contains = insensitiveContains(q)
  return {
    OR: [
      { title: contains },
      { description: contains },
      { vendor: { is: { name: contains } } },
      { contract: { is: { name: contains } } },
    ],
  }
}

export function clampAlertPage(page: number, total: number, pageSize: number): number {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  return Math.min(Math.max(1, page), pageCount)
}

export interface ScopedSelection {
  scope: string
  ids: ReadonlySet<string>
}

const EMPTY_SELECTION: ReadonlySet<string> = new Set()

export function selectionForScope(
  selection: ScopedSelection,
  scope: string,
): ReadonlySet<string> {
  return selection.scope === scope ? selection.ids : EMPTY_SELECTION
}

export function withoutSelected(
  selected: ReadonlySet<string>,
  removed: readonly string[],
): ReadonlySet<string> {
  if (!removed.some((id) => selected.has(id))) return selected
  const next = new Set(selected)
  for (const id of removed) next.delete(id)
  return next
}
