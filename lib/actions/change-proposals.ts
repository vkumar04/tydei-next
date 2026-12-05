"use server"

import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { requireAuth, requireFacility } from "@/lib/actions/auth"
import { requireVendorDivisionScope, callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import {
  primaryContractOwnershipWhereVendor,
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { CreateChangeProposalInput, ReviewChangeProposalInput } from "@/lib/validators/change-proposals"
import { createChangeProposalSchema, reviewChangeProposalSchema } from "@/lib/validators/change-proposals"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { unstable_rethrow } from "next/navigation"
import {
  actionOk,
  failAction,
  UserFacingError,
  type ActionResult,
} from "@/lib/action-result"

export async function getChangeProposal(id: string) {
  const session = await requireAuth()

  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  const facilityId = member?.organization?.facility?.id
  const vendorId = member?.organization?.vendor?.id
  if (!facilityId && !vendorId) throw new Error("Not found")

  const proposal = await prisma.contractChangeProposal.findFirst({
    where: facilityId
      ? { id, facilityId }
      : {
          id,
          vendorId,
          contract: contractsOwnedByVendor(
            vendorId as string,
            await callerVendorDivisionIds(session.user.id, vendorId as string),
          ),
        },
    include: { contract: { select: { name: true, vendorName: true } } },
  })

  if (!proposal) throw new Error("Not found")

  return serialize({
    ...proposal,
    contractName: proposal.contract.name,
    submittedAt: proposal.submittedAt.toISOString(),
    reviewedAt: proposal.reviewedAt?.toISOString() ?? null,
  })
}

export async function getPendingProposals(_facilityId?: string) {
  const { facility } = await requireFacility()

  const proposals = await prisma.contractChangeProposal.findMany({
    where: { facilityId: facility.id, status: "pending" },
    include: { contract: { select: { name: true } } },
    orderBy: { submittedAt: "desc" },
  })

  return serialize(proposals.map((p) => ({
    ...p,
    contractName: p.contract.name,
    submittedAt: p.submittedAt.toISOString(),
    reviewedAt: p.reviewedAt?.toISOString() ?? null,
  })))
}

export async function getVendorChangeProposals(_vendorId?: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const proposals = await prisma.contractChangeProposal.findMany({
    where: {
      vendorId: vendor.id,
      status: { not: "withdrawn" },
      contract: contractsOwnedByVendor(vendor.id, divisionIds),
    },
    include: { contract: { select: { name: true } } },
    orderBy: { submittedAt: "desc" },
  })

  return serialize(proposals.map((p) => ({
    ...p,
    contractName: p.contract.name,
    submittedAt: p.submittedAt.toISOString(),
    reviewedAt: p.reviewedAt?.toISOString() ?? null,
  })))
}

export async function createChangeProposal(
  input: CreateChangeProposalInput,
): Promise<ActionResult<{ id: string }>> {
  let vendorId: string | undefined
  try {
    const { vendor, divisionIds } = await requireVendorDivisionScope()
    vendorId = vendor.id
    await requireCanMutate()
    const data = createChangeProposalSchema.parse(input)

    const contract = await prisma.contract.findFirst({
      where: primaryContractOwnershipWhereVendor(data.contractId, vendor.id, divisionIds),
      select: { id: true, vendorId: true, facilityId: true, facility: { select: { name: true } } },
    })
    if (!contract) {
      throw new UserFacingError("Contract not found or not owned by this vendor.")
    }
    if (!contract.facilityId) {
      throw new UserFacingError(
        "This contract has no facility to review a proposal. Contact the facility directly.",
      )
    }

    const proposal = await prisma.contractChangeProposal.create({
      data: {
        contractId: data.contractId,
        vendorId: vendor.id,
        vendorName: vendor.name,
        facilityId: contract.facilityId,
        facilityName: contract.facility?.name ?? null,
        proposalType: data.proposalType,
        changes: JSON.parse(JSON.stringify(data.changes)),
        proposedTerms: data.proposedTerms
          ? JSON.parse(JSON.stringify(data.proposedTerms))
          : undefined,
        vendorMessage: data.vendorMessage,
      },
      select: { id: true },
    })
    return actionOk({ id: proposal.id })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[createChangeProposal]", err, "Could not submit the change proposal.", {
      vendorId,
      contractId: input.contractId,
    })
  }
}

export async function reviewChangeProposal(
  id: string,
  input: ReviewChangeProposalInput
) {
  const { facility } = await requireFacility()
  const data = reviewChangeProposalSchema.parse(input)

  const {
    approveContractChangeProposal,
    rejectContractChangeProposal,
    requestProposalRevision,
    counterContractChangeProposal,
  } = await import("@/lib/actions/contracts/proposals")

  const decision =
    data.action === "approve"
      ? await approveContractChangeProposal(id)
      : data.action === "reject"
        ? await rejectContractChangeProposal(id, data.notes ?? "")
        : data.action === "revision_requested"
          ? await requestProposalRevision(id, data.notes ?? "")
          : await counterContractChangeProposal(id, data.notes ?? "")
  if (!decision.ok) throw new Error(decision.error)

  const updated = await prisma.contractChangeProposal.findFirstOrThrow({
    where: { id, contract: { facilityId: facility.id } },
  })
  return serialize(updated)
}

export async function withdrawChangeProposal(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  let vendorId: string | undefined
  try {
    const { vendor, user, divisionIds } = await requireVendorDivisionScope()
    vendorId = vendor.id
    await requireCanMutate()

    const where = {
      id,
      vendorId: vendor.id,
      status: "pending" as const,
      contract: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    }
    const proposal = await prisma.contractChangeProposal.findFirst({
      where,
      select: { contractId: true },
    })
    const result = proposal
      ? await prisma.contractChangeProposal.updateMany({
          where,
          data: { status: "withdrawn", reviewNotes: "Withdrawn by vendor" },
        })
      : { count: 0 }
    if (!proposal || result.count === 0) {
      throw new UserFacingError(
        "This proposal can no longer be withdrawn. It may have been reviewed already.",
      )
    }
    await logAudit({
      userId: user.id,
      action: "contract_change_proposal.withdrawn",
      entityType: "contract_change_proposal",
      entityId: id,
      metadata: { contractId: proposal.contractId, vendorId: vendor.id },
    })
    return actionOk({ id })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[withdrawChangeProposal]", err, "Could not withdraw the change proposal.", {
      vendorId,
      proposalId: id,
    })
  }
}
