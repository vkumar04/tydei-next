import type { Prisma } from "@/lib/generated/prisma/client"
import type { AiAdvisoryProposal } from "./types"

export type ContractChangeProposalKind =
  | "pricing"
  | "term_addition"
  | "term_modification"
  | "status_change"
  | "facility_scope"
  | "other"

export interface ContractChangeProposalInput {
  contractId: string
  kind: ContractChangeProposalKind
  reasoning: string
  confidence: number
  beforeSnapshot: unknown
  afterSnapshot: unknown
}

export interface AiContractChangePayload {
  source: "ai_advisor"
  kind: ContractChangeProposalKind
  confidence: number
  reasoning: string
  beforeSnapshot: unknown
  afterSnapshot: unknown
}

function clampConfidence(value: number): number {
  if (Number.isNaN(value)) return 0
  if (value >= 1) return 1
  if (value <= 0) return 0
  return value
}

export function buildContractChangeProposal(
  input: ContractChangeProposalInput,
): Prisma.ContractChangeProposalUncheckedCreateInput {
  const confidence = clampConfidence(input.confidence)

  const payload: AiContractChangePayload = {
    source: "ai_advisor",
    kind: input.kind,
    confidence,
    reasoning: input.reasoning,
    beforeSnapshot: input.beforeSnapshot,
    afterSnapshot: input.afterSnapshot,
  }

  return {
    contractId: input.contractId,
    vendorId: "",
    vendorName: "",
    facilityId: null,
    facilityName: null,
    proposalType: "contract_edit",
    status: "pending",
    changes: payload as unknown as Prisma.InputJsonValue,
    vendorMessage: input.reasoning,
  }
}

export interface ContractChangeProposalRow {
  id: string
  changes: Prisma.JsonValue
  submittedAt: Date
  vendorMessage: string | null
}

export function isAiContractChangePayload(
  value: unknown,
): value is AiContractChangePayload {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  return (
    v.source === "ai_advisor" &&
    typeof v.kind === "string" &&
    typeof v.confidence === "number" &&
    typeof v.reasoning === "string"
  )
}

export function serializeProposalForUi(
  proposal: ContractChangeProposalRow,
): AiAdvisoryProposal<{ before: unknown; after: unknown }> {
  if (!isAiContractChangePayload(proposal.changes)) {
    throw new Error(
      `ContractChangeProposal ${proposal.id} is not an AI-authored proposal (missing source="ai_advisor" in changes JSON)`,
    )
  }

  const payload = proposal.changes

  return {
    id: proposal.id,
    kind: "contract_change",
    title: titleFromKind(payload.kind),
    reasoning: payload.reasoning,
    confidence: payload.confidence,
    suggestion: {
      before: payload.beforeSnapshot,
      after: payload.afterSnapshot,
    },
    generatedAt: proposal.submittedAt,
  }
}

function titleFromKind(kind: ContractChangeProposalKind): string {
  switch (kind) {
    case "pricing":
      return "Pricing change"
    case "term_addition":
      return "New term added"
    case "term_modification":
      return "Term modification"
    case "status_change":
      return "Contract status change"
    case "facility_scope":
      return "Facility scope change"
    case "other":
      return "Contract change"
  }
}
