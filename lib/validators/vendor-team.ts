export const VENDOR_INVITE_ROLES = ["member", "admin"] as const

export type VendorInviteRole = (typeof VENDOR_INVITE_ROLES)[number]

export const VENDOR_INVITE_ROLE_OPTIONS: ReadonlyArray<{
  value: VendorInviteRole
  label: string
}> = [
  { value: "member", label: "Member (read-only until a Super User raises access)" },
  { value: "admin", label: "Admin" },
]
