import { dividendProposalImpactInputsSchema } from "@/lib/validators/dividend-proposals"
import {
  computePurchaseDividendImpact,
  lineItemsToProforma,
  DEFAULT_DIVIDEND_ASSUMPTIONS,
  type DividendAssumptions,
  type DividendVerdict,
  type PurchaseDividendImpact,
} from "./proforma-pnl"

export interface DividendProposalSummary {
  verdict: DividendVerdict
  noiImpact: number
  annualDividendImpact: number
  netPresentValue: number
  paybackYears: number | null
}

export function resolveProposalAssumptions(payload: unknown): DividendAssumptions {
  const parsed = dividendProposalImpactInputsSchema.safeParse(payload)
  return parsed.success && parsed.data.assumptions
    ? parsed.data.assumptions
    : DEFAULT_DIVIDEND_ASSUMPTIONS
}

export function computeDividendImpactFromPayload(
  payload: unknown,
): PurchaseDividendImpact | null {
  const parsed = dividendProposalImpactInputsSchema.safeParse(payload)
  if (!parsed.success) return null
  return computePurchaseDividendImpact(
    lineItemsToProforma(parsed.data.lineItems),
    parsed.data.purchase,
    parsed.data.assumptions ?? DEFAULT_DIVIDEND_ASSUMPTIONS,
  )
}

export function resolveDividendProposalSummary(
  payload: unknown,
): DividendProposalSummary | null {
  const impact = computeDividendImpactFromPayload(payload)
  if (!impact) return null
  return {
    verdict: impact.verdict,
    noiImpact: impact.noiImpact,
    annualDividendImpact: impact.annualDividendImpact,
    netPresentValue: impact.netPresentValue,
    paybackYears: impact.paybackYears,
  }
}
