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
