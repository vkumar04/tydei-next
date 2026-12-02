export type DateRangePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "ytd"
  | "last_12_months"

export interface DateRange {
  from: Date
  to: Date
}

export function resolveDateRange(
  preset: DateRangePreset,
  now: Date = new Date(),
): DateRange {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const day = now.getUTCDate()

  switch (preset) {
    case "today": {
      return { from: startOfDay(year, month, day), to: endOfDay(year, month, day) }
    }
    case "yesterday": {
      const y = addDaysUTC(year, month, day, -1)
      return {
        from: startOfDay(y.year, y.month, y.day),
        to: endOfDay(y.year, y.month, y.day),
      }
    }
    case "this_week": {
      const weekStart = startOfIsoWeek(year, month, day)
      const weekEnd = addDaysUTC(weekStart.year, weekStart.month, weekStart.day, 6)
      return {
        from: startOfDay(weekStart.year, weekStart.month, weekStart.day),
        to: endOfDay(weekEnd.year, weekEnd.month, weekEnd.day),
      }
    }
    case "last_week": {
      const thisWeekStart = startOfIsoWeek(year, month, day)
      const lastWeekStart = addDaysUTC(
        thisWeekStart.year,
        thisWeekStart.month,
        thisWeekStart.day,
        -7,
      )
      const lastWeekEnd = addDaysUTC(
        lastWeekStart.year,
        lastWeekStart.month,
        lastWeekStart.day,
        6,
      )
      return {
        from: startOfDay(lastWeekStart.year, lastWeekStart.month, lastWeekStart.day),
        to: endOfDay(lastWeekEnd.year, lastWeekEnd.month, lastWeekEnd.day),
      }
    }
    case "this_month": {
      const lastDay = daysInMonthUTC(year, month)
      return {
        from: startOfDay(year, month, 1),
        to: endOfDay(year, month, lastDay),
      }
    }
    case "last_month": {
      const lastMonth = month === 0 ? 11 : month - 1
      const lastMonthYear = month === 0 ? year - 1 : year
      const lastDay = daysInMonthUTC(lastMonthYear, lastMonth)
      return {
        from: startOfDay(lastMonthYear, lastMonth, 1),
        to: endOfDay(lastMonthYear, lastMonth, lastDay),
      }
    }
    case "this_quarter": {
      const qStartMonth = Math.floor(month / 3) * 3
      const qEndMonth = qStartMonth + 2
      const lastDay = daysInMonthUTC(year, qEndMonth)
      return {
        from: startOfDay(year, qStartMonth, 1),
        to: endOfDay(year, qEndMonth, lastDay),
      }
    }
    case "last_quarter": {
      const qStartMonth = Math.floor(month / 3) * 3
      let lastQStartMonth = qStartMonth - 3
      let lastQYear = year
      if (lastQStartMonth < 0) {
        lastQStartMonth += 12
        lastQYear -= 1
      }
      const lastQEndMonth = lastQStartMonth + 2
      const lastDay = daysInMonthUTC(lastQYear, lastQEndMonth)
      return {
        from: startOfDay(lastQYear, lastQStartMonth, 1),
        to: endOfDay(lastQYear, lastQEndMonth, lastDay),
      }
    }
    case "ytd": {
      return {
        from: startOfDay(year, 0, 1),
        to: endOfDay(year, month, day),
      }
    }
    case "last_12_months": {
      const start = addDaysUTC(
        ...shiftMonths(year, month, day, -12),
        1,
      )
      return {
        from: startOfDay(start.year, start.month, start.day),
        to: endOfDay(year, month, day),
      }
    }
  }
}

function startOfDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 0, 0, 0, 0))
}

function endOfDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 23, 59, 59, 999))
}

function daysInMonthUTC(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
}

interface Ymd {
  year: number
  month: number
  day: number
}

function addDaysUTC(
  year: number,
  month: number,
  day: number,
  delta: number,
): Ymd {
  const d = new Date(Date.UTC(year, month, day))
  d.setUTCDate(d.getUTCDate() + delta)
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
  }
}

function shiftMonths(
  year: number,
  month: number,
  day: number,
  deltaMonths: number,
): [number, number, number] {
  const totalMonths = year * 12 + month + deltaMonths
  const newYear = Math.floor(totalMonths / 12)
  const newMonth = ((totalMonths % 12) + 12) % 12
  const maxDay = daysInMonthUTC(newYear, newMonth)
  const newDay = Math.min(day, maxDay)
  return [newYear, newMonth, newDay]
}

function startOfIsoWeek(year: number, month: number, day: number): Ymd {
  const d = new Date(Date.UTC(year, month, day))
  const dow = d.getUTCDay()
  const offset = (dow + 6) % 7
  return addDaysUTC(year, month, day, -offset)
}
