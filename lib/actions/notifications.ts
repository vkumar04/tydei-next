import { prisma } from "@/lib/db"
import { requireAuth, requireFacility } from "@/lib/actions/auth"
import { createInAppNotificationsInternal } from "@/lib/notifications/in-app-helper"
import { sendEmail } from "@/lib/email"
import {
  pendingContractSubmittedEmail,
  pendingContractDecisionEmail,
} from "@/lib/emails/render"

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

export async function notifyFacilityOfPendingContract(input: {
  facilityId: string
  contractName: string
  vendorName: string
  facilityName?: string | null
  pendingId: string
}): Promise<{ sent: number }> {
  await requireAuth()
  try {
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

export async function notifyVendorOfPendingDecision(input: {
  contractName: string
  vendorName: string
  facilityName?: string | null
  pendingId: string
  approvedContractId?: string | null
  decision: "approved" | "rejected" | "revision_requested"
  reviewNotes?: string | null
}): Promise<{ sent: number }> {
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
