import { describe, it, expect } from "vitest"
import { aiCreditTierFormState } from "@/components/admin/ai-credit-tier-state"

const base = { isLoading: false, isError: false, picked: null, isSaving: false } as const

describe("aiCreditTierFormState", () => {
  it("blocks saving when the current tier could not be loaded", () => {
    const state = aiCreditTierFormState({ ...base, isError: true, currentTierId: undefined })
    expect(state.notice).toBe("error")
    expect(state.canSave).toBe(false)
  })

  it("blocks saving while the current tier is loading", () => {
    const state = aiCreditTierFormState({ ...base, isLoading: true, currentTierId: undefined })
    expect(state.notice).toBe("loading")
    expect(state.canSave).toBe(false)
  })

  it("preselects the tenant's own tier, not Enterprise", () => {
    const state = aiCreditTierFormState({ ...base, currentTierId: "starter" })
    expect(state).toEqual({ notice: "current", tierId: "starter", canSave: true })
  })

  it("offers Enterprise only when the tenant has no credit account", () => {
    const state = aiCreditTierFormState({ ...base, currentTierId: null })
    expect(state).toEqual({ notice: "none", tierId: "enterprise", canSave: true })
  })

  it("uses the admin's pick and blocks a second save while one is running", () => {
    expect(aiCreditTierFormState({ ...base, currentTierId: "starter", picked: "professional" }).tierId).toBe(
      "professional",
    )
    expect(aiCreditTierFormState({ ...base, currentTierId: "starter", isSaving: true }).canSave).toBe(false)
  })
})
