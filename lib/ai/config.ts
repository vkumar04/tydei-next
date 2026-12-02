import { anthropic } from "@ai-sdk/anthropic"

export const claudeModel = anthropic("claude-opus-5-5")

export const claudeSonnet = anthropic("claude-sonnet-5-5")
export const claudeHaiku = anthropic("claude-haiku-5-5")

export const claudeExtractionModel = claudeSonnet
export const claudeExtractionFallback = claudeHaiku

export const AI_CREDIT_COSTS = {
  document_extraction_per_page: 2,
  contract_classification: 5,
  full_contract_analysis: 25,
  ai_chat_question: 3,
  ai_contract_description: 5,
  ai_recommendation: 10,
  rebate_calculation: 10,
  contract_comparison: 20,
  market_share_analysis: 15,
  report_generation: 20,
  supply_matching: 5,
} as const

export type AIAction = keyof typeof AI_CREDIT_COSTS
