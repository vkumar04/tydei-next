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
  it("warns that out-of-term linked cases price $0", () => {
    warnStrandedPayorLinks("Payor contract update", {
      strandedPayorLinks: { outOfTerm: 3, ineligible: 0 },
    })
    expect(warning).toHaveBeenCalledTimes(1)
    const [message, options] = warning.mock.calls[0]
    expect(message).toBe(
      "Payor contract update succeeded, but 3 linked cases now have surgery dates outside the contract's term and price $0. Widen the term or re-link the cases.",
    )
    expect(options).toEqual({ duration: 12_000 })
  })

  it("uses the singular for one case", () => {
    expect(strandedPayorLinksMessage("Edit", { outOfTerm: 1, ineligible: 0 })).toBe(
      "Edit succeeded, but 1 linked case now has a surgery date outside the contract's term and prices $0. Widen the term or re-link the cases.",
    )
  })

  it("warns that a non-eligible status makes the links fall back to payor-class matching", () => {
    const message = strandedPayorLinksMessage("Edit", { outOfTerm: 0, ineligible: 2 })
    expect(message).toContain("2 linked cases no longer price from this contract")
    expect(message).toContain("payor-class matching applies")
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
