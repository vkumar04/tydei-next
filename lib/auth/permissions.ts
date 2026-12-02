export type AccessTier = "super" | "advanced" | "user"

export type AccessSide = "facility" | "vendor"

export type Permission =
  | "settings.view"
  | "settings.manage"
  | "members.manage"
  | "mutate"

export interface AccessContext {
  tier: AccessTier
  side: AccessSide
  divisionId?: string | null
}

const SUPER: ReadonlySet<Permission> = new Set<Permission>([
  "settings.view",
  "settings.manage",
  "members.manage",
  "mutate",
])

const ADVANCED: ReadonlySet<Permission> = new Set<Permission>(["mutate"])

const USER: ReadonlySet<Permission> = new Set<Permission>([])

const MATRIX: Record<AccessTier, ReadonlySet<Permission>> = {
  super: SUPER,
  advanced: ADVANCED,
  user: USER,
}

export function can(perm: Permission, ctx: AccessContext): boolean {
  return (MATRIX[ctx.tier] ?? USER).has(perm)
}

export function canMutate(tier: AccessTier): boolean {
  return (MATRIX[tier] ?? USER).has("mutate")
}

export function canManageSettings(tier: AccessTier): boolean {
  return (MATRIX[tier] ?? USER).has("settings.manage")
}

export const ACCESS_TIER_LABELS: Record<AccessTier, string> = {
  super: "Super User",
  advanced: "Advanced User",
  user: "User (read-only)",
}

export const ACCESS_TIERS: readonly AccessTier[] = ["super", "advanced", "user"]
