import type { Prisma } from "@/lib/generated/prisma/client"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  buildCategoryWhereClause,
  type CategoryScopedTermLike,
} from "@/lib/contracts/cog-category-filter"
import {
  getTrailing12MonthWindow,
  type TrailingWindow,
} from "@/lib/dates/trailing-window"

export interface TermSpendWindowTerm {
  evaluationPeriod?: string | null
  effectiveStart?: Date | null
  effectiveEnd?: Date | null
}

export interface TermSpendWindowContract {
  effectiveDate: Date
  expirationDate: Date | null
}

export function termSpendWindow(
  term: TermSpendWindowTerm,
  contract: TermSpendWindowContract,
  asOf: Date = new Date(),
): TrailingWindow {
  const trailing = getTrailing12MonthWindow(asOf)
  const floors = [contract.effectiveDate.getTime()]
  if (term.evaluationPeriod !== "lifetime") floors.push(trailing.start.getTime())
  if (term.effectiveStart) floors.push(term.effectiveStart.getTime())
  const ceilings = [trailing.end.getTime()]
  if (contract.expirationDate) ceilings.push(contract.expirationDate.getTime())
  if (term.effectiveEnd) ceilings.push(term.effectiveEnd.getTime())
  return {
    start: new Date(Math.max(...floors)),
    end: new Date(Math.min(...ceilings)),
  }
}

export interface TermScopedSpendWhereInput {
  facilityId: string | readonly string[]
  vendorIds: string[]
  term: CategoryScopedTermLike & TermSpendWindowTerm
  contract: TermSpendWindowContract
  cogCategoryUniverse?: readonly string[]
  asOf?: Date
}

export function termScopedSpendWhere(
  input: TermScopedSpendWhereInput,
): Prisma.COGRecordWhereInput {
  const window = termSpendWindow(input.term, input.contract, input.asOf)
  return {
    ...cogFacilityWhere(input.facilityId),
    vendorId: { in: input.vendorIds },
    transactionDate: { gte: window.start, lte: window.end },
    ...buildCategoryWhereClause(input.term, input.cogCategoryUniverse),
  }
}
