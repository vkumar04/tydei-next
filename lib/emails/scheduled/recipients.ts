import "server-only"
import { prisma } from "@/lib/db"
import { parseUserNotificationPrefs } from "@/lib/notifications/prefs"
import { vendorDivisionIdsForTier } from "@/lib/divisions/division-ids-for-tier"
import type { NotificationPreferences } from "@/lib/validators/settings"

export interface EmailRecipient {
  userId: string
  email: string
  prefs: NotificationPreferences
}

export interface VendorEmailRecipient extends EmailRecipient {
  divisionIds: string[] | undefined
}

export interface FacilityAudience {
  facilityId: string
  facilityName: string
  recipients: EmailRecipient[]
}

export interface VendorAudience {
  vendorId: string
  vendorName: string
  recipients: VendorEmailRecipient[]
}

const ELIGIBLE_USER = { emailVerified: true, deactivatedAt: null }

const MEMBER_SELECT = {
  userId: true,
  accessTier: true,
  user: { select: { email: true } },
} as const

export async function loadFacilityAudiences(
  facilityIds?: string[],
): Promise<FacilityAudience[]> {
  const facilities = await prisma.facility.findMany({
    where: {
      status: "active",
      organizationId: { not: null },
      ...(facilityIds ? { id: { in: facilityIds } } : {}),
    },
    select: {
      id: true,
      name: true,
      organization: {
        select: {
          metadata: true,
          members: { where: { user: ELIGIBLE_USER }, select: MEMBER_SELECT },
        },
      },
    },
    orderBy: { id: "asc" },
  })
  return facilities.map((f) => ({
    facilityId: f.id,
    facilityName: f.name,
    recipients: (f.organization?.members ?? []).map((m) => ({
      userId: m.userId,
      email: m.user.email,
      prefs: parseUserNotificationPrefs(f.organization?.metadata, m.userId),
    })),
  }))
}

export async function loadVendorAudiences(
  vendorIds?: string[],
): Promise<VendorAudience[]> {
  const vendors = await prisma.vendor.findMany({
    where: {
      status: "active",
      organizationId: { not: null },
      ...(vendorIds ? { id: { in: vendorIds } } : {}),
    },
    select: {
      id: true,
      name: true,
      organization: {
        select: {
          metadata: true,
          members: { where: { user: ELIGIBLE_USER }, select: MEMBER_SELECT },
        },
      },
    },
    orderBy: { id: "asc" },
  })
  const out: VendorAudience[] = []
  for (const v of vendors) {
    const recipients: VendorEmailRecipient[] = []
    for (const m of v.organization?.members ?? []) {
      recipients.push({
        userId: m.userId,
        email: m.user.email,
        prefs: parseUserNotificationPrefs(v.organization?.metadata, m.userId),
        divisionIds: await vendorDivisionIdsForTier(m.userId, v.id, m.accessTier),
      })
    }
    out.push({ vendorId: v.id, vendorName: v.name, recipients })
  }
  return out
}
