import { describe, expect, it } from "vitest"
import { AI_CREDIT_COSTS } from "@/lib/ai/config"
import {
  AI_ACTION_LABELS,
  aiActionLabel,
  aiCreditTotalsByAction,
} from "@/lib/ai/action-labels"

describe("AI credit usage labels and totals", () => {
  it("labels every billed action", () => {
    for (const action of Object.keys(AI_CREDIT_COSTS)) {
      expect(aiActionLabel(action)).not.toBe(action)
    }
    expect(aiActionLabel("unknown_action")).toBe("unknown_action")
  })

  it("names the 25-credit action as the contract extraction it bills", () => {
    expect(AI_CREDIT_COSTS.full_contract_analysis).toBe(25)
    expect(AI_ACTION_LABELS.full_contract_analysis).toMatch(/^Contract Extraction/)
    expect(AI_CREDIT_COSTS.document_extraction_per_page).toBe(2)
    expect(AI_ACTION_LABELS.document_extraction_per_page).toMatch(/^Invoice Extraction/)
  })

  it("totals the period breakdown per action and prefers it to the capped history", () => {
    const totals = aiCreditTotalsByAction(
      [{ action: "full_contract_analysis", totalCredits: 50 }],
      [{ action: "full_contract_analysis", creditsUsed: 25 }],
    )
    expect(totals?.get("full_contract_analysis")).toBe(50)
    expect(totals?.get("ai_chat_question") ?? 0).toBe(0)
  })

  it("falls back to the usage history and is null only while nothing has loaded", () => {
    const totals = aiCreditTotalsByAction(undefined, [
      { action: "ai_chat_question", creditsUsed: 3 },
      { action: "ai_chat_question", creditsUsed: 3 },
    ])
    expect(totals?.get("ai_chat_question")).toBe(6)
    expect(aiCreditTotalsByAction(undefined, undefined)).toBeNull()
    expect(aiCreditTotalsByAction([], undefined)?.size).toBe(0)
  })
})
