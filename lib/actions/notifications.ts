import { prisma } from "@/lib/db"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { sumEarnedRebatesInWindow } from "@/lib/contracts/rebate-earned-filter"
import { requireAuth, requireFacility } from "@/lib/actions/auth"
import { createInAppNotificationsInternal } from "@/lib/notifications/in-app-helper"
import { sendEmail } from "@/lib/email"
import {
  alertNotificationEmail,
  renewalReminderEmail,
  weeklyDigestEmail,
  pendingContractSubmittedEmail,
  pendingContractDecisionEmail,
} from "@/lib/emails/render"
import { readNotificationPrefsForEntity } from "@/lib/notifications/prefs"

// ─── Helpers ────────────────────────────────────────────────────

/**
 * Returns an array of email addresses for all members of the organization
 * linked to a given facility.
 */
async function getFacilityMemberEmails(facilityId: string): Promise<string[]> {
  const facility = await prisma.facility.findUnique({
    where: { id: facilityId },
    select: {
      organization: {
        select: {
          members: {
            select: { user: { select: { email: true } } },
          },
        },
      },
    },
  })

  return (
    facility?.organization?.members.map((m) => m.user.email) ?? []
  )
}

/**
 * Charles 2026-04-25: peer of `getFacilityMemberEmails` returning
 * userIds for the in-app Notification fanout. Same query shape;
 * different projection.
 */
async function getFacilityMemberUserIds(facilityId: string): Promise<string[]> {
  const facility = await prisma.facility.findUnique({
    where: { id: facilityId },
    select: {
      organization: {
        select: {
          members: {
            select: { user: { select: { id: true } } },
          },
        },
      },
    },
  })
  return facility?.organization?.members.map((m) => m.user.id) ?? []
}

async function getVendorMemberUserIds(vendorId: string): Promise<string[]> {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: {
      organization: {
        select: {
          members: {
            select: { user: { select: { id: true } } },
          },
        },
      },
    },
  })
  return vendor?.organization?.members.map((m) => m.user.id) ?? []
}

/**
 * Charles 2026-04-25 (vendor-mirror Phase 1): same as
 * `getFacilityMemberEmails` but for vendor orgs. Used to notify the
 * vendor when their pending submission is approved / rejected /
 * revision-requested.
 */
async function getVendorMemberEmails(vendorId: string): Promise<string[]> {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: {
      organization: {
        select: {
          members: {
            select: { user: { select: { email: true } } },
          },
        },
      },
    },
  })
  return vendor?.organization?.members.map((m) => m.user.email) ?? []
}

/**
 * Check whether email notifications are enabled for a given entity.
 * Maps alert types to preference keys.
 */
const ALERT_TYPE_TO_PREF: Record<string, string> = {
  off_contract: "offContract",
  expiring_contract: "expiringContracts",
  tier_threshold: "tierThresholds",
  rebate_due: "rebateDue",
  payment_due: "paymentDue",
  pricing_error: "pricingErrors",
  compliance: "compliance",
}

async function shouldSendEmail(
  entityId: string,
  alertType?: string
): Promise<boolean> {
  try {
    // Server-internal by-entity read — `entityId` here comes from an
    // owned row (alert.facilityId etc.), never from the wire. The
    // session-scoped RPC in settings.ts no longer accepts foreign ids
    // (2026-06-09 audit).
    const prefs = await readNotificationPrefsForEntity(entityId)
    if (!prefs.emailEnabled) return false
    if (alertType) {
      const prefKey = ALERT_TYPE_TO_PREF[alertType]
      if (prefKey && prefKey in prefs) {
        return (prefs as Record<string, boolean>)[prefKey] !== false
      }
    }
    return true
  } catch {
    // If preferences can't be loaded (e.g. no auth context), default to sending
    return true
  }
}

// ─── Send Alert Notification ────────────────────────────────────

export async function sendAlertNotification(alertId: string): Promise<void> {
  // Charles audit round-9 BLOCKER: notification email actions are
  // server-internal helpers but were RPC-callable with no auth.
  // Pre-fix any client could enumerate alertIds and trigger emails.
  await requireAuth()
  const alert = await prisma.alert.findUnique({
    where: { id: alertId },
    include: {
      contract: { select: { name: true } },
      vendor: { select: { name: true } },
    },
  })

  if (!alert || !alert.facilityId) return

  const emailEnabled = await shouldSendEmail(
    alert.facilityId,
    alert.alertType
  )
  if (!emailEnabled) return

  const emails = await getFacilityMemberEmails(alert.facilityId)
  if (emails.length === 0) return

  const { subject, html, text } = await alertNotificationEmail({
    title: alert.title,
    description: alert.description,
    severity: alert.severity,
    alertType: alert.alertType,
    actionLink: alert.actionLink,
    contractName: alert.contract?.name,
    vendorName: alert.vendor?.name,
  })

  await Promise.allSettled(
    emails.map((to) => sendEmail({ to, subject, html, text }))
  )
}

// ─── Send Renewal Reminders ─────────────────────────────────────

export async function sendRenewalReminders(): Promise<{
  sent: number
}> {
  // Charles audit round-9 BLOCKER: cron-style fleet-wide email
  // dispatch must require an authenticated session at minimum
  // (cron job context can pass through requireAuth via a service
  // user; if cron needs unauthenticated invocation, move this out
  // of "use server" into an internal module).
  await requireAuth()
  const now = new Date()
  let sent = 0

  const windows = [
    { days: 30 },
    { days: 60 },
    { days: 90 },
  ]

  for (const { days } of windows) {
    const cutoff = new Date(now.getTime() + days * 24 * 60 * 60 * 1000)
    // Find contracts that expire within this window but after now
    const contracts = await prisma.contract.findMany({
      where: {
        status: { in: ["active", "expiring"] },
        expirationDate: { lte: cutoff, gte: now },
        facilityId: { not: null },
      },
      include: {
        vendor: { select: { name: true } },
        facility: { select: { id: true, name: true } },
      },
    })

    for (const contract of contracts) {
      if (!contract.facilityId || !contract.facility) continue

      const emailEnabled = await shouldSendEmail(
        contract.facilityId,
        "expiring_contract"
      )
      if (!emailEnabled) continue

      const emails = await getFacilityMemberEmails(contract.facilityId)
      if (emails.length === 0) continue

      const { subject, html, text } = await renewalReminderEmail(
        {
          contractName: contract.name,
          vendorName: contract.vendor.name,
          expirationDate: contract.expirationDate
            .toISOString()
            .split("T")[0],
          contractId: contract.id,
        },
        days
      )

      await Promise.allSettled(
        emails.map((to) => sendEmail({ to, subject, html, text }))
      )
      sent += emails.length
    }
  }

  return { sent }
}

// ─── Send Weekly Digest ─────────────────────────────────────────

export async function sendWeeklyDigest(
  facilityId: string
): Promise<{ sent: number }> {
  // Charles audit round-9 BLOCKER: gate the weekly-digest email
  // dispatch. Caller must be authenticated; weekly digest is a
  // cron-style server action.
  await requireAuth()
  const emailEnabled = await shouldSendEmail(facilityId)
  if (!emailEnabled) return { sent: 0 }

  const emails = await getFacilityMemberEmails(facilityId)
  if (emails.length === 0) return { sent: 0 }

  const facility = await prisma.facility.findUnique({
    where: { id: facilityId },
    select: { name: true },
  })

  const now = new Date()
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
  const ninetyDaysFromNow = new Date(
    now.getTime() + 90 * 24 * 60 * 60 * 1000
  )

  const [
    newAlerts,
    activeContracts,
    expiringContracts,
    recentCOG,
    recentOffContract,
    recentRebates,
  ] = await Promise.all([
    prisma.alert.count({
      where: {
        facilityId,
        status: "new_alert",
        createdAt: { gte: oneWeekAgo },
      },
    }),
    prisma.contract.count({
      where: { facilityId, ...inForceContractWhere(now) },
    }),
    prisma.contract.count({
      where: {
        facilityId,
        status: { in: ["active", "expiring"] },
        expirationDate: { lte: ninetyDaysFromNow, gte: now },
      },
    }),
    prisma.cOGRecord.aggregate({
      where: { facilityId, transactionDate: { gte: oneWeekAgo } },
      _sum: { extendedPrice: true },
    }),
    prisma.purchaseOrder.aggregate({
      where: {
        facilityId,
        isOffContract: true,
        orderDate: { gte: oneWeekAgo },
      },
      _sum: { totalCost: true },
    }),
    prisma.rebate.findMany({
      where: { facilityId, payPeriodEnd: { gte: oneWeekAgo, lte: now } },
      select: { payPeriodEnd: true, rebateEarned: true },
    }),
  ])

  const { subject, html, text } = await weeklyDigestEmail({
    facilityName: facility?.name ?? "Your Facility",
    newAlerts,
    activeContracts,
    expiringContracts,
    totalSpend: Number(recentCOG._sum.extendedPrice ?? 0),
    rebatesEarned: sumEarnedRebatesInWindow(recentRebates, oneWeekAgo, now),
    offContractSpend: Number(recentOffContract._sum.totalCost ?? 0),
  })

  await Promise.allSettled(
    emails.map((to) => sendEmail({ to, subject, html, text }))
  )

  return { sent: emails.length }
}

// ─── Pending-contract notifications (vendor-mirror Phase 1) ─────

/**
 * Send a notification to every member of the facility's org when a
 * vendor submits a pending contract for review. Best-effort — failures
 * log but never block the submission. Charles 2026-04-25.
 */
export async function notifyFacilityOfPendingContract(input: {
  facilityId: string
  contractName: string
  vendorName: string
  facilityName?: string | null
  pendingId: string
}): Promise<{ sent: number }> {
  // Charles audit round-9 BLOCKER: this is intended as a post-write
  // hook called by createPendingContract (which authenticates).
  // Adding requireAuth makes the RPC surface non-anonymous so an
  // attacker can't fire spoofed pending-contract notifications by
  // enumerating facilityIds.
  await requireAuth()
  try {
    // In-app: write a Notification row per facility-org member so
    // the top-bar bell surfaces it even if email is misconfigured.
    // Charles 2026-04-25 (audit follow-up).
    const userIds = await getFacilityMemberUserIds(input.facilityId)
    if (userIds.length > 0) {
      void createInAppNotificationsInternal({
        userIds,
        type: "pending_contract_submitted",
        title: `${input.vendorName} submitted a contract`,
        body: input.contractName,
        payload: { pendingId: input.pendingId, vendorName: input.vendorName },
        actionUrl: `/dashboard/contracts`,
      })
    }
    const emails = await getFacilityMemberEmails(input.facilityId)
    if (emails.length === 0) return { sent: 0 }
    const { subject, html, text } = await pendingContractSubmittedEmail({
      contractName: input.contractName,
      vendorName: input.vendorName,
      facilityName: input.facilityName,
      pendingId: input.pendingId,
    })
    await Promise.allSettled(
      emails.map((to) => sendEmail({ to, subject, html, text })),
    )
    return { sent: emails.length }
  } catch (err) {
    console.warn("[notifyFacilityOfPendingContract] failed", err)
    return { sent: 0 }
  }
}

/**
 * Send a notification to every member of the vendor's org when the
 * facility approves / rejects / requests revisions on a pending
 * contract. Best-effort. Charles 2026-04-25.
 */
export async function notifyVendorOfPendingDecision(input: {
  contractName: string
  vendorName: string
  facilityName?: string | null
  pendingId: string
  /**
   * Charles audit pass-4 round-3: when decision === "approved", the
   * pending row is in terminal state and the edit page is stale —
   * the vendor should land on the new approved Contract instead.
   */
  approvedContractId?: string | null
  decision: "approved" | "rejected" | "revision_requested"
  reviewNotes?: string | null
}): Promise<{ sent: number }> {
  // Charles audit Iter3-B1 (CRITICAL — confirmed exploit): pre-fix
  // this action accepted `vendorId` from input under requireAuth()
  // only, so Stryker user wrote a fake "Submission approved:
  // SPOOF-FROM-STRYKER" notification + email into Medtronic's inbox
  // via a direct Server Action call.
  //
  // Hardened path: the caller MUST be a member of the facility-org
  // that owns the pending contract referenced by `pendingId`. The
  // `vendorId` is then DERIVED from the row, never trusted from the
  // wire. This matches the actual call sites
  // (approve/reject/requestRevision in pending-contracts.ts) which
  // are all `requireFacility()`-gated and operate on a row they just
  // looked up by `{ id, facilityId: facility.id }`.
  const session = await requireFacility()
  const pending = await prisma.pendingContract.findUniqueOrThrow({
    where: { id: input.pendingId },
    select: { vendorId: true, facilityId: true },
  })
  if (pending.facilityId !== session.facility.id) {
    throw new Error(
      "Not authorized: pending contract belongs to a different facility",
    )
  }
  const vendorId = pending.vendorId
  try {
    const userIds = await getVendorMemberUserIds(vendorId)
    if (userIds.length > 0) {
      const decisionLabel =
        input.decision === "approved"
          ? "approved"
          : input.decision === "rejected"
            ? "rejected"
            : "needs revision"
      void createInAppNotificationsInternal({
        userIds,
        type: `pending_contract_${input.decision}`,
        title: `Submission ${decisionLabel}: ${input.contractName}`,
        body: input.reviewNotes ?? null,
        payload: {
          pendingId: input.pendingId,
          decision: input.decision,
          facilityName: input.facilityName,
        },
        actionUrl:
          input.decision === "approved" && input.approvedContractId
            ? `/vendor/contracts/${input.approvedContractId}`
            : `/vendor/contracts/pending/${input.pendingId}/edit`,
      })
    }
    const emails = await getVendorMemberEmails(vendorId)
    if (emails.length === 0) return { sent: 0 }
    const { subject, html, text } = await pendingContractDecisionEmail({
      contractName: input.contractName,
      vendorName: input.vendorName,
      facilityName: input.facilityName,
      pendingId: input.pendingId,
      decision: input.decision,
      reviewNotes: input.reviewNotes,
    })
    await Promise.allSettled(
      emails.map((to) => sendEmail({ to, subject, html, text })),
    )
    return { sent: emails.length }
  } catch (err) {
    console.warn("[notifyVendorOfPendingDecision] failed", err)
    return { sent: 0 }
  }
}
