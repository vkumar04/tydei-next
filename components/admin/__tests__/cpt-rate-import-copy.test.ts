import { describe, it, expect } from "vitest"
import {
  CPT_RATE_IMPORT_MODE_NOTE,
  cptRateImportSummary,
} from "@/components/admin/cpt-rate-import-copy"
import { healthSystemDeleteBlockedMessage } from "@/lib/admin/health-system-delete"

describe("CPT rate import copy", () => {
  it("says the import adds or replaces and never removes rates", () => {
    expect(CPT_RATE_IMPORT_MODE_NOTE).toMatch(/added or replaced/)
    expect(CPT_RATE_IMPORT_MODE_NOTE).toMatch(/every other existing rate is kept/)
    expect(CPT_RATE_IMPORT_MODE_NOTE).not.toMatch(/replace all/i)
  })

  it("summarises counts, mentioning skipped rows only when there are some", () => {
    expect(cptRateImportSummary({ added: 2, replaced: 1, skipped: 0, total: 9 })).toBe(
      "Rates imported: 2 added, 1 replaced. The contract now has 9 rates.",
    )
    expect(cptRateImportSummary({ added: 0, replaced: 1, skipped: 3, total: 1 })).toBe(
      "Rates imported: 0 added, 1 replaced, 3 skipped. The contract now has 1 rate.",
    )
  })
})

describe("health system delete refusal", () => {
  it("names the facility count with the right grammar", () => {
    expect(healthSystemDeleteBlockedMessage("QA", 1)).toMatch(/1 facility still belongs to it\. Remove that facility/)
    expect(healthSystemDeleteBlockedMessage("QA", 3)).toMatch(/3 facilities still belong to it\. Remove those facilities/)
  })
})
