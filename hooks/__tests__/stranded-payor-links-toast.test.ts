import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const warning = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { warning } }))

import {
  strandedPayorLinksMessage,
  warnStrandedPayorLinks,
} from "@/hooks/stranded-payor-links-toast"

beforeEach(() => warning.mockClear())

describe("warnStrandedPayorLinks", () => {
  it("says how many linked cases are outside the term, without claiming the edit caused it", () => {
    warnStrandedPayorLinks("Payor contract update", {
      strandedPayorLinks: { outOfTerm: 3, ineligible: 0 },
    })
    expect(warning).toHaveBeenCalledTimes(1)
    const [message, options] = warning.mock.calls[0]
    expect(message).toBe(
      "Payor contract update succeeded. 3 linked cases are outside the contract's term: they are left off this contract's margin card and, without a stored reimbursement, price $0. Widen the term or re-link the cases.",
    )
    expect(message).not.toMatch(/\bnow\b|no longer/)
    expect(options).toEqual({ duration: 12_000 })
  })

  it("uses the singular for one case", () => {
    expect(strandedPayorLinksMessage("Edit", { outOfTerm: 1, ineligible: 0 })).toBe(
      "Edit succeeded. 1 linked case is outside the contract's term: it is left off this contract's margin card and, without a stored reimbursement, prices $0. Widen the term or re-link the cases.",
    )
  })

  it("says a non-eligible status makes the links fall back to payor-class matching", () => {
    const message = strandedPayorLinksMessage("Edit", { outOfTerm: 0, ineligible: 2 })
    expect(message).toContain("2 linked cases do not price from this contract")
    expect(message).toContain("payor-class matching applies")
    expect(message).not.toMatch(/\bnow\b|no longer/)
  })

  it("stays silent when the edit stranded nothing", () => {
    warnStrandedPayorLinks("Edit", { strandedPayorLinks: null })
    warnStrandedPayorLinks("Edit", { strandedPayorLinks: { outOfTerm: 0, ineligible: 0 } })
    warnStrandedPayorLinks("Edit", {})
    warnStrandedPayorLinks("Edit", null)
    expect(warning).not.toHaveBeenCalled()
  })

  it("both clients that edit a payor contract surface the warning", () => {
    const src = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8")
    expect(src("hooks/use-payor-contracts-manager.ts")).toContain(
      'warnStrandedPayorLinks("Payor contract update", r)',
    )
    expect(src("components/admin/payor-contract-edit-dialog.tsx")).toContain(
      'warnStrandedPayorLinks("Payor contract update", data)',
    )
  })
})
