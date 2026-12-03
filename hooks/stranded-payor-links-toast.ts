import { toast } from "sonner"

export interface StrandedPayorLinksLike {
  outOfTerm: number
  ineligible: number
}

function linkedCases(n: number): string {
  return `${n} linked case${n === 1 ? "" : "s"}`
}

export function strandedPayorLinksMessage(
  action: string,
  stranded: StrandedPayorLinksLike,
): string | null {
  if (stranded.ineligible > 0) {
    const n = stranded.ineligible
    return `${action} succeeded, but ${linkedCases(n)} no longer price${n === 1 ? "s" : ""} from this contract: only active and expired contracts price cases, so the link is ignored and payor-class matching applies. Restore the status or re-link the cases.`
  }
  if (stranded.outOfTerm > 0) {
    const n = stranded.outOfTerm
    return `${action} succeeded, but ${linkedCases(n)} now ${n === 1 ? "has a surgery date" : "have surgery dates"} outside the contract's term and price${n === 1 ? "s" : ""} $0. Widen the term or re-link the cases.`
  }
  return null
}

export function warnStrandedPayorLinks(
  action: string,
  result: { strandedPayorLinks?: StrandedPayorLinksLike | null } | null | undefined,
): void {
  const stranded = result?.strandedPayorLinks
  if (!stranded) return
  const message = strandedPayorLinksMessage(action, stranded)
  if (message) toast.warning(message, { duration: 12_000 })
}
