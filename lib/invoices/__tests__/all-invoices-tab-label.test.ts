import { describe, it, expect } from "vitest"
import { allInvoicesTabLabel } from "@/lib/invoices/status"

describe("allInvoicesTabLabel", () => {
  it("says how many void invoices the All tab includes", () => {
    expect(allInvoicesTabLabel(11, 2)).toBe("All (11, includes 2 void)")
  })

  it("is the plain count when nothing is void", () => {
    expect(allInvoicesTabLabel(9, 0)).toBe("All (9)")
  })
})
