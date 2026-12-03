import { AlertType } from "@/lib/generated/prisma/enums"

export type { AlertType } from "@/lib/generated/prisma/enums"

export const ALERT_TYPES: readonly AlertType[] = Object.values(AlertType)

export function isKnownAlertType(value: string): value is AlertType {
  return (ALERT_TYPES as readonly string[]).includes(value)
}
