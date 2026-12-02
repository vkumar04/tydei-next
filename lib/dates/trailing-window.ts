export interface TrailingWindow {
  start: Date
  end: Date
}

export function getTrailing12MonthWindow(asOf: Date = new Date()): TrailingWindow {
  const end = new Date(asOf)
  const start = new Date(end)
  start.setMonth(start.getMonth() - 12)
  return { start, end }
}
