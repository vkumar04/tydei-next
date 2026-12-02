export type ProposalDecision = "approved" | "rejected" | "countered"

export interface ProposedTermsInput {
  effectiveDate: string | Date | null
  expirationDate: string | Date | null
  priceChangePercent?: number | null
  rebateRateChangePercent?: number | null
  narrative?: string | null
}

export interface ValidatedProposedTerms {
  effectiveDate: Date | null
  expirationDate: Date | null
  priceChangePercent: number | null
  rebateRateChangePercent: number | null
  narrative: string | null
}

export class ProposalValidationError extends Error {
  constructor(
    public field: string,
    public reason: string,
  ) {
    super(`Invalid proposed terms: ${field} — ${reason}`)
  }
}

function parseDate(v: string | Date | null): Date | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
  if (typeof v === "string" && v.trim().length > 0) {
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

export function validateProposedTerms(
  input: unknown,
): ValidatedProposedTerms {
  if (input === null || typeof input !== "object") {
    throw new ProposalValidationError("input", "expected object")
  }
  const rec = input as Record<string, unknown>

  const effectiveDate = parseDate(rec.effectiveDate as string | Date | null)
  const expirationDate = parseDate(rec.expirationDate as string | Date | null)

  if (effectiveDate && expirationDate && expirationDate <= effectiveDate) {
    throw new ProposalValidationError(
      "expirationDate",
      "must be strictly after effectiveDate",
    )
  }

  const priceChangePercent =
    rec.priceChangePercent === null || rec.priceChangePercent === undefined
      ? null
      : Number(rec.priceChangePercent)
  if (priceChangePercent !== null && !Number.isFinite(priceChangePercent)) {
    throw new ProposalValidationError(
      "priceChangePercent",
      "must be a finite number",
    )
  }
  if (priceChangePercent !== null && Math.abs(priceChangePercent) > 100) {
    throw new ProposalValidationError(
      "priceChangePercent",
      "out of range (|%| must be ≤ 100)",
    )
  }

  const rebateRateChangePercent =
    rec.rebateRateChangePercent === null ||
    rec.rebateRateChangePercent === undefined
      ? null
      : Number(rec.rebateRateChangePercent)
  if (
    rebateRateChangePercent !== null &&
    !Number.isFinite(rebateRateChangePercent)
  ) {
    throw new ProposalValidationError(
      "rebateRateChangePercent",
      "must be a finite number",
    )
  }
  if (
    rebateRateChangePercent !== null &&
    Math.abs(rebateRateChangePercent) > 100
  ) {
    throw new ProposalValidationError(
      "rebateRateChangePercent",
      "out of range (|%| must be ≤ 100)",
    )
  }

  const narrative =
    typeof rec.narrative === "string" && rec.narrative.trim().length > 0
      ? rec.narrative.trim()
      : null

  return {
    effectiveDate,
    expirationDate,
    priceChangePercent,
    rebateRateChangePercent,
    narrative,
  }
}

export interface ReviewDecisionInput {
  decision: ProposalDecision
  note: string
}

export interface ValidatedReviewDecision {
  decision: ProposalDecision
  note: string
}

export function validateReviewDecision(
  input: unknown,
): ValidatedReviewDecision {
  if (input === null || typeof input !== "object") {
    throw new ProposalValidationError("input", "expected object")
  }
  const rec = input as Record<string, unknown>

  const decision = rec.decision
  if (
    typeof decision !== "string" ||
    !["approved", "rejected", "countered"].includes(decision)
  ) {
    throw new ProposalValidationError(
      "decision",
      "must be 'approved', 'rejected', or 'countered'",
    )
  }

  const note = typeof rec.note === "string" ? rec.note.trim() : ""

  if ((decision === "rejected" || decision === "countered") && note.length < 10) {
    throw new ProposalValidationError(
      "note",
      `${decision} requires a note ≥ 10 characters`,
    )
  }

  return {
    decision: decision as ProposalDecision,
    note,
  }
}
