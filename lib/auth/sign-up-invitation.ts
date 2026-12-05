export const SIGN_UP_INVITATION_HEADER = "x-invitation-id"
export const SIGN_UP_INVITATION_PARAM = "invitation"

export function acceptInvitationPath(invitationId: string): string {
  return `/accept-invitation?id=${encodeURIComponent(invitationId)}`
}

export function signUpPathForInvitation(invitationId: string): string {
  return `/sign-up?${SIGN_UP_INVITATION_PARAM}=${encodeURIComponent(invitationId)}`
}

export function invitationIdFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get(SIGN_UP_INVITATION_PARAM)?.trim()
  return id ? id : null
}
