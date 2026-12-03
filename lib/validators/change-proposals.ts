import { z } from "zod"

export const proposalChangeSchema = z.object({
  field: z.string().trim(),
  currentValue: z.string().trim(),
  proposedValue: z.string().trim(),
})

export type ProposalChange = z.infer<typeof proposalChangeSchema>

export function isRealProposalChange(change: ProposalChange): boolean {
  const field = change.field.trim()
  const proposed = change.proposedValue.trim()
  if (field.length === 0 || proposed.length === 0) return false
  return proposed !== change.currentValue.trim()
}

function hasProposedTerms(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === "object") return Object.keys(value).length > 0
  return true
}

export const NO_REAL_CHANGE_MESSAGE =
  "Add at least one change with a field and a proposed value that differs from the current value."

export const createChangeProposalSchema = z.object({
  contractId: z.string().min(1, "Contract is required"),
  vendorId: z.string().min(1),
  vendorName: z.string().min(1),
  facilityId: z.string().optional(),
  facilityName: z.string().optional(),
  proposalType: z.enum(["term_change", "new_term", "remove_term", "contract_edit"]),
  changes: z.array(proposalChangeSchema).max(100),
  proposedTerms: z.unknown().optional(),
  vendorMessage: z.string().max(5000).optional(),
}).transform((data) => ({
  ...data,
  changes: data.changes.filter(isRealProposalChange),
})).refine(
  (data) => data.changes.length > 0 || hasProposedTerms(data.proposedTerms),
  { message: NO_REAL_CHANGE_MESSAGE, path: ["changes"] },
)

export type CreateChangeProposalInput = z.input<typeof createChangeProposalSchema>

export const reviewChangeProposalSchema = z.object({
  action: z.enum(["approve", "reject", "revision_requested", "counter_propose"]),
  reviewedBy: z.string().min(1),
  notes: z.string().optional(),
})

export type ReviewChangeProposalInput = z.infer<typeof reviewChangeProposalSchema>
