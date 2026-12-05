export function formatCarveOutDeletedDate(deletedAt: Date | string): string {
  const d = deletedAt instanceof Date ? deletedAt : new Date(deletedAt)
  if (Number.isNaN(d.getTime())) return "an earlier date"
  return d.toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

export function carveOutTermNotRecreatedNotice(deletedAt: Date | string): string {
  return `The carve-out term was not recreated because it was deleted on ${formatCarveOutDeletedDate(deletedAt)}. The carve-out rates in the file are saved but carve nothing until a carve-out term exists; add one under Terms if it should apply.`
}
