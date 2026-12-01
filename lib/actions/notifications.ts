import { prisma } from "@/lib/db"
import { requireAuth, requireFacility } from "@/lib/actions/auth"
import { createInAppNotificationsInternal } from "@/lib/notifications/in-app-helper"
import { sendEmail } from "@/lib/email"
import {
  pendingContractSubmittedEmail,
  pendingContractDecisionEmail,
} from "@/lib/emails/render"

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
