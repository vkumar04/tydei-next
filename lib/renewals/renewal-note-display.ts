export function authorInitials(
  authorName: string | null | undefined,
  authorId: string,
): string {
  const trimmed = (authorName ?? "").trim()
  if (trimmed.length > 0) {
    const parts = trimmed.split(/\s+/).filter((p) => p.length > 0)
    const letters = parts.slice(0, 2).map((p) => p[0]).join("")
    if (letters.length > 0) return letters.toUpperCase()
  }
  const prefix = authorId.slice(0, 2)
  return (prefix.length > 0 ? prefix : "??").toUpperCase()
}

export function authorDisplayName(
  authorName: string | null | undefined,
): string {
  const trimmed = (authorName ?? "").trim()
  return trimmed.length > 0 ? trimmed : "Team member"
}
