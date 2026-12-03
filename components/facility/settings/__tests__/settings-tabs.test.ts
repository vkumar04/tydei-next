import { describe, it, expect } from "vitest"
import { resolveSettingsTab } from "@/components/facility/settings/settings-tabs"

describe("resolveSettingsTab", () => {
  it("keeps a requested org tab for a Super user", () => {
    expect(resolveSettingsTab("members", true)).toBe("members")
  })

  it("defaults a Super user to the facility profile", () => {
    expect(resolveSettingsTab(undefined, true)).toBe("profile")
    expect(resolveSettingsTab("nope", true)).toBe("profile")
  })

  it("never opens an org tab for a non-Super user", () => {
    expect(resolveSettingsTab("members", false)).toBe("my-account")
    expect(resolveSettingsTab("billing", false)).toBe("my-account")
  })

  it("opens My Account for everyone who asks for it", () => {
    expect(resolveSettingsTab("my-account", false)).toBe("my-account")
    expect(resolveSettingsTab("my-account", true)).toBe("my-account")
  })
})
