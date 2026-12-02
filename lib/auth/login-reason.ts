export const LOGIN_REASONS = ["tenant_inactive", "deactivated"] as const

export type LoginReason = (typeof LOGIN_REASONS)[number]

const MESSAGES: Record<LoginReason, string> = {
  tenant_inactive:
    "Your organization's access is paused — contact your administrator.",
  deactivated: "Your account has been deactivated — contact your administrator.",
}

export function loginPathFor(reason: LoginReason): string {
  return `/login?reason=${reason}`
}

export function isLoginReason(value: string | null | undefined): value is LoginReason {
  return (LOGIN_REASONS as readonly string[]).includes(value ?? "")
}

export function loginReasonMessage(value: string | null | undefined): string | null {
  return isLoginReason(value) ? MESSAGES[value] : null
}
