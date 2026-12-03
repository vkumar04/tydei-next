export const ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS = 48 * 60 * 60

export function invitationLifetimeLabel(
  seconds: number = ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
): string {
  const hours = Math.round(seconds / 3600)
  if (hours >= 72 && hours % 24 === 0) return `${hours / 24} days`
  return hours === 1 ? "1 hour" : `${hours} hours`
}
