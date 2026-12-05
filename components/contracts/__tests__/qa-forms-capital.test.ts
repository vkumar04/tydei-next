import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  buildSeededCapitalLineItem,
  reseedUntouchedCapitalItem,
} from "@/components/contracts/capital-line-items-editor"
import { rebateSplitLabel } from "@/components/contracts/tie-in-rebate-split"
import { accrualTimelineEmptyMessage } from "@/components/contracts/contract-accrual-timeline"
import {
  CAPITAL_ITEMS_LOAD_FAILED_MESSAGE,
  capitalLoadSaveBlock,
} from "@/lib/contracts/capital-items-load"

const source = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")

describe("AI extraction values survive the COG autofill", () => {
  const code = source("components/contracts/new-contract-client.tsx")

  it("marks the extracted total and annual value dirty so useAutoFillWhenPristine skips them", () => {
    expect(code).toMatch(/const AI_FILLED = \{ shouldDirty: true \} as const/)
    expect(code).toMatch(/form\.setValue\("totalValue", data\.totalValue, AI_FILLED\)/)
    expect(code).toMatch(/form\.setValue\("annualValue", [^\n]*AI_FILLED\)/)
  })
})

describe("one source for the contract total and annual value", () => {
  it("drops the all-time vendor COG autofill from the shared form", () => {
    const form = source("components/contracts/contract-form.tsx")
    expect(form).not.toMatch(/getVendorCOGSpend/)
  })

  it("lets the deriver fill only the total; Annual Value is always total ÷ years", () => {
    for (const rel of [
      "components/contracts/new-contract-client.tsx",
      "components/contracts/edit-contract-client.tsx",
    ]) {
      expect(source(rel)).toMatch(/return \{ totalValue: r\.totalValue \}/)
      expect(source(rel)).not.toMatch(/annualValue: r\.annualValue/)
    }
  })
})

describe("the dead capital Linked Contract picker is gone", () => {
  it("renders no local-only link picker", () => {
    const form = source("components/contracts/contract-form.tsx")
    expect(form).not.toMatch(/Linked Contract/)
    expect(form).not.toMatch(/linkedContract/)
  })
})

describe("capital edit save", () => {
  const code = source("components/contracts/edit-contract-client.tsx")

  it("checks the capital schedule before any write and saves items and schedule in one action", () => {
    const check = code.indexOf("capitalDraftsScheduleProblem(capitalItems)")
    const firstWrite = code.indexOf("updateMutation.mutateAsync")
    expect(check).toBeGreaterThan(-1)
    expect(check).toBeLessThan(firstWrite)
    expect(code).toMatch(/saveContractCapitalItems\(/)
    expect(code).not.toMatch(/saveCustomCapitalSchedule\(/)
  })

  it("shows the success toast only after the whole save", () => {
    const hook = source("hooks/use-contracts.ts")
    expect(hook).not.toMatch(/Contract updated successfully/)
    const success = code.indexOf('toast.success("Contract updated successfully")')
    expect(success).toBeGreaterThan(code.indexOf("saveContractCapitalItems("))
  })
})

describe("capital preview dates", () => {
  it("passes the contract's effective date to the editor in every form", () => {
    for (const rel of [
      "components/contracts/new-contract-client.tsx",
      "components/contracts/edit-contract-client.tsx",
      "components/vendor/contracts/vendor-contract-submission.tsx",
    ]) {
      expect(source(rel)).toMatch(/<CapitalLineItemsEditor[\s\S]*?effectiveDate=\{/)
    }
    expect(source("components/contracts/capital-line-items-editor.tsx")).not.toMatch(
      /effectiveStart=\{new Date\(\)/,
    )
  })
})

describe("reseedUntouchedCapitalItem", () => {
  const seeded = buildSeededCapitalLineItem({ financedTotal: 2_026_117, contractName: "Robot" })

  it("follows the contract total while the seeded item is untouched", () => {
    const next = reseedUntouchedCapitalItem([seeded], seeded, 1_562_493.84)
    expect(next?.contractTotal).toBe(1_562_493.84)
    expect(next?._uid).toBe(seeded._uid)
  })

  it("leaves an item the user edited, or a second item, alone", () => {
    const edited = { ...seeded, contractTotal: 900_000 }
    expect(reseedUntouchedCapitalItem([edited], seeded, 1_562_493.84)).toBeNull()
    expect(reseedUntouchedCapitalItem([seeded, edited], seeded, 1_562_493.84)).toBeNull()
    expect(reseedUntouchedCapitalItem([seeded], null, 1_562_493.84)).toBeNull()
  })
})

describe("rebateSplitLabel", () => {
  it("says on a capital contract that the paydown is collected rebates including linked tie-ins", () => {
    expect(rebateSplitLabel("capital", { capitalPaydown: 60_000, cash: 0 }, 1)).toBe(
      "$60,000 of collected rebates applied to capital, including linked tie-in contracts · $0 cash rebate",
    )
  })

  it("does not mention linked tie-ins on a capital contract that has none", () => {
    expect(rebateSplitLabel("capital", { capitalPaydown: 5_000, cash: 0 }, 0)).toBe(
      "$5,000 applied to capital · $0 cash rebate",
    )
  })

  it("keeps the tie-in wording", () => {
    expect(rebateSplitLabel("tie_in", { capitalPaydown: 1_000, cash: 250 })).toBe(
      "$1,000 applied to capital · $250 cash rebate",
    )
  })
})

describe("accrualTimelineEmptyMessage", () => {
  it("does not say 'No tiers defined' when the contract has tiers", () => {
    expect(
      accrualTimelineEmptyMessage({ hasCarveOutTerm: false, hasTiers: true, scope: "vendor" }),
    ).toMatch(/contract-tagged purchases/)
    expect(
      accrualTimelineEmptyMessage({ hasCarveOutTerm: false, hasTiers: true, scope: "facility" }),
    ).not.toMatch(/No tiers/)
    expect(
      accrualTimelineEmptyMessage({ hasCarveOutTerm: false, hasTiers: false, scope: "facility" }),
    ).toMatch(/No tiers defined/)
  })
})

describe("the edit form never saves capital items it has not loaded", () => {
  const code = source("components/contracts/edit-contract-client.tsx")

  it("blocks a capital or tie-in save while the items load or after the load failed", () => {
    expect(capitalLoadSaveBlock("capital", "loading")).toMatch(/still loading/)
    expect(capitalLoadSaveBlock("tie_in", "failed")).toBe(CAPITAL_ITEMS_LOAD_FAILED_MESSAGE)
    expect(capitalLoadSaveBlock("tie_in", "loaded")).toBeNull()
    expect(capitalLoadSaveBlock("usage", "failed")).toBeNull()
  })

  it("checks the load state before the first write and records a load failure", () => {
    const block = code.indexOf("capitalLoadSaveBlock(t, capitalLoad)")
    expect(block).toBeGreaterThan(-1)
    expect(block).toBeLessThan(code.indexOf("updateMutation.mutateAsync"))
    expect(code).toMatch(/\.catch\([\s\S]{0,200}setCapitalLoad\("failed"\)/)
  })

  it("sends capital items only for a capital or tie-in contract", () => {
    expect(code).toMatch(/const capitalResult = !isCapitalType\s*\? null\s*: await saveContractCapitalItems\(/)
  })
})
