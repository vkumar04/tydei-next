import { Prisma } from "@/lib/generated/prisma/client"

type Row = Record<string, unknown>
type Where = Record<string, unknown>

function matchJsonPath(value: unknown, cond: Record<string, unknown>): boolean {
  let current: unknown = value
  for (const key of cond.path as string[]) {
    current =
      current !== null && typeof current === "object"
        ? (current as Record<string, unknown>)[key]
        : undefined
  }
  const isNullish = current === null || current === undefined
  if ("equals" in cond) {
    return cond.equals === Prisma.AnyNull ? isNullish : current === cond.equals
  }
  if ("not" in cond) {
    return cond.not === Prisma.AnyNull ? !isNullish : !isNullish && current !== cond.not
  }
  return true
}

function matchField(value: unknown, cond: unknown): boolean {
  if (cond === null) return value === null || value === undefined
  if (typeof cond !== "object" || cond instanceof Date) return value === cond
  const c = cond as Record<string, unknown>
  if (Array.isArray(c.path)) return matchJsonPath(value, c)
  for (const [op, arg] of Object.entries(c)) {
    switch (op) {
      case "in":
        if (!(arg as unknown[]).includes(value)) return false
        break
      case "notIn":
        if ((arg as unknown[]).includes(value)) return false
        break
      case "not":
        if (arg === null ? value === null || value === undefined : matchField(value, arg)) return false
        break
      case "equals":
        if (value !== arg) return false
        break
      case "has":
        if (!Array.isArray(value) || !value.includes(arg)) return false
        break
      case "hasSome":
        if (!Array.isArray(value) || !(arg as unknown[]).some((a) => value.includes(a))) return false
        break
      case "none":
        if (
          Array.isArray(value) &&
          value.some((v) => matchesWhere(v as Row, arg as Where))
        )
          return false
        break
      case "some":
        if (
          !Array.isArray(value) ||
          !value.some((v) => matchesWhere(v as Row, arg as Where))
        )
          return false
        break
      case "gt":
        if (!((value as number) > (arg as number))) return false
        break
      case "gte":
        if (!((value as number) >= (arg as number))) return false
        break
      case "lt":
        if (!((value as number) < (arg as number))) return false
        break
      case "lte":
        if (!((value as number) <= (arg as number))) return false
        break
      default:
        if (value && typeof value === "object") {
          if (!matchesWhere(value as Row, { [op]: arg })) return false
        } else return false
    }
  }
  return true
}

export function matchesWhere(row: Row, where: Where | undefined): boolean {
  if (!where) return true
  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue
    if (key === "AND") {
      const list = Array.isArray(cond) ? cond : [cond]
      if (!list.every((w) => matchesWhere(row, w as Where))) return false
    } else if (key === "OR") {
      if (!(cond as Where[]).some((w) => matchesWhere(row, w))) return false
    } else if (key === "NOT") {
      const list = Array.isArray(cond) ? cond : [cond]
      if (list.some((w) => matchesWhere(row, w as Where))) return false
    } else if (!matchField(row[key], cond)) return false
  }
  return true
}
