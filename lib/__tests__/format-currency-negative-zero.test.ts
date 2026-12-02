import { describe, expect, it } from "vitest"
import { formatCompactCurrency, formatCurrency } from "@/lib/formatting"

describe("formatCurrency never renders a negative zero", () => {
  it("renders -0 as $0", () => {
    expect(formatCurrency(-0)).toBe("$0")
    expect(formatCurrency(-0, true)).toBe("$0.00")
  })

  it("renders tiny negatives that round to zero as $0", () => {
    expect(formatCurrency(-1e-9)).toBe("$0")
    expect(formatCurrency(-0.4)).toBe("$0")
    expect(formatCurrency(-0.004, true)).toBe("$0.00")
    expect(formatCurrency(4000 - 2500.0000000001 - 1499.9999999999)).toBe("$0")
    expect(formatCompactCurrency(-1e-9)).toBe("$0")
  })

  it("keeps real negatives and positives", () => {
    expect(formatCurrency(-0.6)).toBe("-$1")
    expect(formatCurrency(-0.006, true)).toBe("-$0.01")
    expect(formatCurrency(-1250)).toBe("-$1,250")
    expect(formatCurrency(1250.5, true)).toBe("$1,250.50")
  })
})
