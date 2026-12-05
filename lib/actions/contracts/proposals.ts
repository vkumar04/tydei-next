"use server"

import { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import {
  ProposalNotPendingError,
  proposalNotPendingResult,
  type ProposalDecisionResult,
} from "@/lib/contracts/proposal-decision-result"

async function notifyVendorOfProposalDecision(input: {
  proposalId: string
  vendorId: string
  contractId: string
  decision: "approved" | "rejected" | "revision_requested"
  reviewNotes: string | null
}): Promise<void> {
  try {
    const { createInAppNotificationsInternal } = await import(
      "@/lib/notifications/in-app-helper"
    )
    const vendor = await prisma.vendor.findUnique({
      where: { id: input.vendorId },
      select: {
        organization: {
          select: { members: { select: { user: { select: { id: true } } } } },
        },
      },
    })
    const userIds =
      vendor?.organization?.members.map((m) => m.user.id) ?? []
    if (userIds.length === 0) return
    const decisionLabel =
      input.decision === "approved"
        ? "approved"
        : input.decision === "rejected"
          ? "rejected"
          : "needs revision"
    await createInAppNotificationsInternal({
      userIds,
      type: `contract_change_proposal_${input.decision}`,
      title: `Your contract change proposal was ${decisionLabel}`,
      body: input.reviewNotes,
      payload: {
        proposalId: input.proposalId,
        contractId: input.contractId,
        decision: input.decision,
      },
      actionUrl: `/vendor/contracts/${input.contractId}`,
    })
  } catch (err) {
    console.warn("[notifyVendorOfProposalDecision] failed", err)
  }
}

export async function getPendingProposalsForContract(contractId: string) {
  const { facility } = await requireFacility()
  const proposals = await prisma.contractChangeProposal.findMany({
    where: {
      contractId,
      status: "pending",
      contract: { facilityId: facility.id },
    },
    orderBy: { submittedAt: "desc" },
  })
  return serialize(proposals)
}

export async function approveContractChangeProposal(
  proposalId: string,
): Promise<ProposalDecisionResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const proposal = await prisma.contractChangeProposal.findUniqueOrThrow({
    where: { id: proposalId },
    include: { contract: { select: { id: true, facilityId: true } } },
  })

  if (proposal.contract.facilityId !== facility.id) {
    throw new Error("Forbidden: proposal belongs to a different facility")
  }
  if (proposal.status !== "pending") return proposalNotPendingResult()

  const contractUpdateData = extractContractUpdateData(
    proposal.proposalType,
    proposal.changes as Prisma.JsonValue,
  )

  try {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.contractChangeProposal.updateMany({
        where: { id: proposalId, status: "pending", contract: { facilityId: facility.id } },
        data: {
          status: "approved",
          reviewedAt: new Date(),
          reviewedBy: user.id,
        },
      })
      if (claimed.count === 0) throw new ProposalNotPendingError()
      if (contractUpdateData && Object.keys(contractUpdateData).length > 0) {
        await tx.contract.update({
          where: { id: proposal.contractId },
          data: contractUpdateData,
        })
      }
    })
  } catch (err) {
    if (err instanceof ProposalNotPendingError) return proposalNotPendingResult()
    throw err
  }

  await logAudit({
    userId: user.id,
    action: "contract_change_proposal.approved",
    entityType: "contract_change_proposal",
    entityId: proposalId,
    metadata: {
      contractId: proposal.contractId,
      changes: (proposal.changes ?? null) as Prisma.InputJsonValue,
    },
  })

  await notifyVendorOfProposalDecision({
    proposalId,
    vendorId: proposal.vendorId,
    contractId: proposal.contractId,
    decision: "approved",
    reviewNotes: null,
  })
  return { ok: true }
}

export async function rejectContractChangeProposal(
  proposalId: string,
  notes: string,
): Promise<ProposalDecisionResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const proposal = await prisma.contractChangeProposal.findUniqueOrThrow({
    where: { id: proposalId },
    include: { contract: { select: { facilityId: true } } },
  })
  if (proposal.contract.facilityId !== facility.id) {
    throw new Error("Forbidden: proposal belongs to a different facility")
  }
  if (proposal.status !== "pending") return proposalNotPendingResult()

  const claimed = await prisma.contractChangeProposal.updateMany({
    where: { id: proposalId, status: "pending", contract: { facilityId: facility.id } },
    data: {
      status: "rejected",
      reviewNotes: notes,
      reviewedAt: new Date(),
      reviewedBy: user.id,
    },
  })
  if (claimed.count === 0) return proposalNotPendingResult()

  await logAudit({
    userId: user.id,
    action: "contract_change_proposal.rejected",
    entityType: "contract_change_proposal",
    entityId: proposalId,
    metadata: { notes },
  })

  await notifyVendorOfProposalDecision({
    proposalId,
    vendorId: proposal.vendorId,
    contractId: proposal.contractId,
    decision: "rejected",
    reviewNotes: notes,
  })
  return { ok: true }
}

export async function requestProposalRevision(
  proposalId: string,
  notes: string,
): Promise<ProposalDecisionResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const proposal = await prisma.contractChangeProposal.findUniqueOrThrow({
    where: { id: proposalId },
    include: { contract: { select: { facilityId: true } } },
  })
  if (proposal.contract.facilityId !== facility.id) {
    throw new Error("Forbidden: proposal belongs to a different facility")
  }
  if (proposal.status !== "pending") return proposalNotPendingResult()

  const claimed = await prisma.contractChangeProposal.updateMany({
    where: { id: proposalId, status: "pending", contract: { facilityId: facility.id } },
    data: {
      status: "revision_requested",
      reviewNotes: notes,
      reviewedAt: new Date(),
      reviewedBy: user.id,
    },
  })
  if (claimed.count === 0) return proposalNotPendingResult()

  await logAudit({
    userId: user.id,
    action: "contract_change_proposal.revision_requested",
    entityType: "contract_change_proposal",
    entityId: proposalId,
    metadata: { notes },
  })

  await notifyVendorOfProposalDecision({
    proposalId,
    vendorId: proposal.vendorId,
    contractId: proposal.contractId,
    decision: "revision_requested",
    reviewNotes: notes,
  })
  return { ok: true }
}

export async function counterContractChangeProposal(
  proposalId: string,
  notes: string,
): Promise<ProposalDecisionResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const proposal = await prisma.contractChangeProposal.findUniqueOrThrow({
    where: { id: proposalId },
    include: { contract: { select: { facilityId: true } } },
  })
  if (proposal.contract.facilityId !== facility.id) {
    throw new Error("Forbidden: proposal belongs to a different facility")
  }
  if (proposal.status !== "pending") return proposalNotPendingResult()
  if (notes.trim().length < 10) {
    throw new Error("Counter-proposal requires a note (min 10 chars)")
  }

  const claimed = await prisma.contractChangeProposal.updateMany({
    where: { id: proposalId, status: "pending", contract: { facilityId: facility.id } },
    data: {
      status: "countered",
      reviewNotes: notes,
      reviewedAt: new Date(),
      reviewedBy: user.id,
    },
  })
  if (claimed.count === 0) return proposalNotPendingResult()

  await logAudit({
    userId: user.id,
    action: "contract_change_proposal.countered",
    entityType: "contract_change_proposal",
    entityId: proposalId,
    metadata: { notes },
  })
  return { ok: true }
}

const ALLOWED_CONTRACT_EDIT_FIELDS: ReadonlySet<ContractEditField> = new Set([
  "name",
  "vendorName",
  "description",
  "totalValue",
  "effectiveDate",
  "expirationDate",
  "notes",
  "contractNumber",
  "annualValue",
  "gpoAffiliation",
  "performancePeriod",
  "rebatePayPeriod",
  "autoRenewal",
  "terminationNoticeDays",
  "amortizationShape",
])

type ContractEditField =
  | "name"
  | "vendorName"
  | "description"
  | "totalValue"
  | "effectiveDate"
  | "expirationDate"
  | "notes"
  | "contractNumber"
  | "annualValue"
  | "gpoAffiliation"
  | "performancePeriod"
  | "rebatePayPeriod"
  | "autoRenewal"
  | "terminationNoticeDays"
  | "amortizationShape"

type ContractEditPatch = Record<string, unknown>

const DATE_FIELDS = new Set<ContractEditField>([
  "effectiveDate",
  "expirationDate",
])
const DECIMAL_FIELDS = new Set<ContractEditField>([
  "totalValue",
  "annualValue",
])
const INT_FIELDS = new Set<ContractEditField>([
  "terminationNoticeDays",
])
const BOOL_FIELDS = new Set<ContractEditField>(["autoRenewal"])

function isAllowedField(name: string): name is ContractEditField {
  return (ALLOWED_CONTRACT_EDIT_FIELDS as ReadonlySet<string>).has(name)
}

function coerceFieldValue(
  field: ContractEditField,
  raw: unknown,
): unknown | undefined {
  if (raw === undefined) return undefined
  if (raw === null) return null

  if (DATE_FIELDS.has(field)) {
    if (raw instanceof Date) return raw
    if (typeof raw === "string" && raw.length > 0) {
      const d = new Date(raw)
      return Number.isNaN(d.getTime()) ? undefined : d
    }
    return undefined
  }
  if (DECIMAL_FIELDS.has(field)) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return new Prisma.Decimal(raw)
    }
    if (typeof raw === "string" && raw.trim().length > 0) {
      const cleaned = raw.replace(/[$,]/g, "")
      const n = Number(cleaned)
      if (Number.isFinite(n)) {
        return new Prisma.Decimal(cleaned)
      }
    }
    return undefined
  }
  if (INT_FIELDS.has(field)) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return Math.trunc(raw)
    }
    if (typeof raw === "string" && raw.trim().length > 0) {
      const n = Number(raw)
      return Number.isFinite(n) ? Math.trunc(n) : undefined
    }
    return undefined
  }
  if (BOOL_FIELDS.has(field)) {
    if (typeof raw === "boolean") return raw
    if (typeof raw === "string") {
      if (raw === "true") return true
      if (raw === "false") return false
    }
    return undefined
  }
  if (typeof raw === "string") return raw
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw)
  return undefined
}

function extractContractUpdateData(
  proposalType: string,
  changes: Prisma.JsonValue,
): ContractEditPatch | null {
  if (proposalType !== "contract_edit") return null
  if (changes === null || changes === undefined) return null

  const patch: ContractEditPatch = {}

  const applyEntry = (field: string, raw: unknown) => {
    if (!isAllowedField(field)) return
    const coerced = coerceFieldValue(field, raw)
    if (coerced === undefined) return
    patch[field] = coerced
  }

  if (Array.isArray(changes)) {
    for (const entry of changes) {
      if (entry === null || typeof entry !== "object") continue
      const row = entry as Record<string, unknown>
      const field = typeof row.field === "string" ? row.field : null
      if (!field) continue
      const value =
        "proposedValue" in row && row.proposedValue !== undefined
          ? row.proposedValue
          : row.newValue
      applyEntry(field, value)
    }
  } else if (typeof changes === "object") {
    for (const [key, value] of Object.entries(
      changes as Record<string, unknown>,
    )) {
      applyEntry(key, value)
    }
  }

  if (Object.keys(patch).length === 0) return null
  return patch
}
