import {
  buildTieInAmortizationSchedule,
  type AmortizationScheduleConfig,
} from "@/lib/rebates/engine/amortization"
import type { AmortizationEntry } from "@/lib/rebates/engine/types"

export interface TermScheduleInput {
  capitalCost: number | null | undefined
  downPayment?: number | null
  interestRate: number | null | undefined
  termMonths: number | null | undefined
  paymentCadence?: AmortizationScheduleConfig["period"] | null
}

export function buildScheduleForTerm(
  input: TermScheduleInput,
): AmortizationEntry[] {
  const capitalCost = Number(input.capitalCost ?? 0)
  const downPayment = Number(input.downPayment ?? 0)
  const interestRate = Number(input.interestRate ?? 0)
  const termMonths = Number(input.termMonths ?? 0)
  const period = input.paymentCadence ?? "monthly"

  const effectivePrincipal = Math.max(0, capitalCost - downPayment)

  return buildTieInAmortizationSchedule({
    capitalCost: effectivePrincipal,
    interestRate,
    termMonths,
    period,
  })
}
