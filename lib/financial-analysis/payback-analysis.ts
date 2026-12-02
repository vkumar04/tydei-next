export interface PaybackInput {
  investmentCost: number
  expectedAnnualBenefit: number
  conservativeFactor?: number
  aggressiveFactor?: number
}

export type PaybackScenarioName = "conservative" | "expected" | "aggressive"

export interface PaybackScenario {
  scenario: PaybackScenarioName
  annualBenefit: number
  paybackYears: number | null
}

export interface PaybackAnalysisResult {
  investmentCost: number
  scenarios: PaybackScenario[]
}

export function computePaybackAnalysis(
  input: PaybackInput,
): PaybackAnalysisResult {
  const conservativeFactor = input.conservativeFactor ?? 0.667
  const aggressiveFactor = input.aggressiveFactor ?? 1.47

  const make = (
    scenario: PaybackScenarioName,
    annualBenefit: number,
  ): PaybackScenario => ({
    scenario,
    annualBenefit,
    paybackYears:
      annualBenefit > 0
        ? Math.round((input.investmentCost / annualBenefit) * 10) / 10
        : null,
  })

  return {
    investmentCost: input.investmentCost,
    scenarios: [
      make("conservative", input.expectedAnnualBenefit * conservativeFactor),
      make("expected", input.expectedAnnualBenefit),
      make("aggressive", input.expectedAnnualBenefit * aggressiveFactor),
    ],
  }
}
