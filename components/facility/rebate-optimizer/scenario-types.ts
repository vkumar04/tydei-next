import type { RebateScenarioInput } from "./scenario-builder"
import type { ScenarioEvaluation } from "./scenario-math"

export interface SavedScenario {
  id: string
  input: RebateScenarioInput
  evaluation: ScenarioEvaluation
  createdAt: number
}

export type { RebateScenarioInput } from "./scenario-builder"
export type { ScenarioEvaluation } from "./scenario-math"
