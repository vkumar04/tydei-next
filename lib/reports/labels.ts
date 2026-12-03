import {
  CONTRACT_TYPE_DEFINITIONS,
  TERM_TYPE_DEFINITIONS,
} from "@/lib/contract-definitions"

export function humanizeEnum(value: string | null | undefined): string {
  if (!value) return "—"
  const words = value.replace(/[_-]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function hasKey<T extends object>(obj: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

export function contractTypeLabel(type: string | null | undefined): string {
  if (type && hasKey(CONTRACT_TYPE_DEFINITIONS, type)) {
    return CONTRACT_TYPE_DEFINITIONS[type].label
  }
  return humanizeEnum(type)
}

export function termTypeLabel(type: string | null | undefined): string {
  if (type === "manual") return "Manual entries"
  if (type && hasKey(TERM_TYPE_DEFINITIONS, type)) {
    return TERM_TYPE_DEFINITIONS[type].label
  }
  return humanizeEnum(type)
}

export function contractStatusLabel(status: string | null | undefined): string {
  return humanizeEnum(status)
}
