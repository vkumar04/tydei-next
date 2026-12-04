import { describe, it, expect } from "vitest"
import { urgencyFor } from "../renewal-reminder"
import { classifyExpirationSeverity } from "@/lib/contracts/lifecycle-status"

describe("renewal reminder email urgency", () => {
  it("uses the shared 14 / 30 day expiring ladder, not 30 / 60", () => {
    expect(urgencyFor(14)).toBe("high")
    expect(urgencyFor(15)).toBe("medium")
    expect(urgencyFor(30)).toBe("medium")
    expect(urgencyFor(31)).toBe("low")
    expect(urgencyFor(60)).toBe("low")
    expect(urgencyFor(90)).toBe("low")
    for (const d of [0, 7, 14, 21, 30, 45, 60, 89, 90]) {
      expect(urgencyFor(d)).toBe(classifyExpirationSeverity(d))
    }
  })
})
