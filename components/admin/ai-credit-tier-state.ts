import { DEFAULT_CREDIT_TIER } from "@/lib/ai/credit-tiers"
import type { CreditTierId } from "@/lib/generated/prisma/enums"

export type AICreditTierNotice = "loading" | "error" | "none" | "current"

export interface AICreditTierFormState {
  notice: AICreditTierNotice
  tierId: CreditTierId
  canSave: boolean
}

export function aiCreditTierFormState(input: {
  isLoading: boolean
  isError: boolean
  currentTierId: CreditTierId | null | undefined
  picked: CreditTierId | null
  isSaving: boolean
}): AICreditTierFormState {
  const notice: AICreditTierNotice = input.isLoading
    ? "loading"
    : input.isError
      ? "error"
      : input.currentTierId
        ? "current"
        : "none"
  const settled = notice === "current" || notice === "none"
  return {
    notice,
    tierId: input.picked ?? input.currentTierId ?? DEFAULT_CREDIT_TIER,
    canSave: settled && !input.isSaving,
  }
}
