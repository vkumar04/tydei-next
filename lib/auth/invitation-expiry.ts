export const ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS = 48 * 60 * 60

export function invitationLifetimeLabel(
  seconds: number = ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
): string {
  const hours = Math.round(seconds / 3600)
  if (hours >= 72 && hours % 24 === 0) return `${hours / 24} days`
  return hours === 1 ? "1 hour" : `${hours} hours`
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@")
  if (at <= 0) return "•••"
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  const shown = local.length <= 2 ? local.charAt(0) : `${local.charAt(0)}${local.charAt(local.length - 1)}`
  const maskedLocal = local.length <= 2 ? `${shown}•••` : `${shown.charAt(0)}•••${shown.charAt(1)}`
  return `${maskedLocal}@${domain}`
}
