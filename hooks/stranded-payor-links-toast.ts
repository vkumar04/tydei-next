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
    return `${action} succeeded. The link on ${linkedCases(n)} is ignored: only active and expired contracts price cases. A case with a stored reimbursement keeps that amount; any other is priced by payor-class matching. Restore the status or re-link the cases.`
  }
  if (stranded.outOfTerm > 0) {
    const n = stranded.outOfTerm
    return `${action} succeeded. ${linkedCases(n)} ${n === 1 ? "is" : "are"} outside the contract's term: ${n === 1 ? "it is" : "they are"} left off this contract's margin card and, without a stored reimbursement, ${n === 1 ? "prices" : "price"} $0. Widen the term or re-link the cases.`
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
