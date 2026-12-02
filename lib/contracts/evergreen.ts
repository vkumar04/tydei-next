export const EVERGREEN_DATE = new Date(Date.UTC(9999, 11, 31))

export const EVERGREEN_MS = EVERGREEN_DATE.getTime()

export function isEvergreen(
  date: Date | string | null | undefined,
): boolean {
  if (date === null || date === undefined || date === "") return false
  const d = date instanceof Date ? date : new Date(date)
  if (isNaN(d.getTime())) return false
  return d.getTime() === EVERGREEN_MS
}
