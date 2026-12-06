import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import {
  payorContractEditInitial,
  payorContractEditPayload,
} from "@/components/admin/payor-contract-edit-dialog"
import { adminUpdatePayorContractSchema } from "@/lib/validators/payor-contracts"

const DETAIL = {
  id: "pc-1",
  payorName: "Aetna",
  payorType: "medicare_advantage",
  contractNumber: "A-1",
  storedStatus: "active",
  effectiveDate: "2024-01-01T00:00:00.000Z",
  expirationDate: "2025-12-31T00:00:00.000Z",
  facilityName: "Lighthouse Surgical Center",
  cptRates: [{ cptCode: "29881", rate: 1, rateKey: "29881|" }],
  grouperRates: [],
  multiProcedureRule: null,
  implantPassthrough: false,
  implantMarkup: 12.5,
  notes: null,
}

describe("payor contract edit form", () => {
  it("starts from the stored values in the freshly loaded detail, not the date-derived status", () => {
    expect(payorContractEditInitial(DETAIL)).toEqual({
      payorName: "Aetna",
      payorType: "medicare_advantage",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: "2024-01-01",
      expirationDate: "2025-12-31",
      implantPassthrough: false,
      implantMarkup: "12.5",
      multiProcedureRule: { primaryPercent: "", secondaryPercent: "", additionalPercent: "" },
      notes: "",
    })
  })

  it("starts the multiple-procedure inputs from the stored rule", () => {
    expect(
      payorContractEditInitial({
        ...DETAIL,
        multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
      }).multiProcedureRule,
    ).toEqual({ primaryPercent: "100", secondaryPercent: "50", additionalPercent: "" })
  })

  it("sends a new multiple-procedure rule on its own, and null to clear one", () => {
    const initial = payorContractEditInitial(DETAIL)
    const withRule = {
      ...initial,
      multiProcedureRule: { primaryPercent: "100", secondaryPercent: "50", additionalPercent: "25" },
    }
    const payload = payorContractEditPayload(initial, withRule)
    expect(payload).toEqual({
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 },
    })
    expect(adminUpdatePayorContractSchema.parse(payload)).toEqual(payload)
    expect(payorContractEditPayload(withRule, initial)).toEqual({ multiProcedureRule: null })
    expect(adminUpdatePayorContractSchema.parse({ multiProcedureRule: null })).toEqual({
      multiProcedureRule: null,
    })
  })

  it("does not send a rule the operator left unchanged or half-typed", () => {
    const initial = payorContractEditInitial({
      ...DETAIL,
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
    })
    expect(
      payorContractEditPayload(initial, {
        ...initial,
        multiProcedureRule: { primaryPercent: "100.0", secondaryPercent: " 50", additionalPercent: "" },
      }),
    ).toEqual({})
    expect(
      payorContractEditPayload(initial, {
        ...initial,
        multiProcedureRule: { primaryPercent: "100", secondaryPercent: "", additionalPercent: "" },
      }),
    ).toEqual({})
  })

  it("sends nothing when the operator changed nothing", () => {
    const initial = payorContractEditInitial(DETAIL)
    expect(payorContractEditPayload(initial, { ...initial })).toEqual({})
  })

  it("sends only the fields the operator changed, so untouched fields cannot overwrite newer values", () => {
    const initial = payorContractEditInitial(DETAIL)
    const payload = payorContractEditPayload(initial, {
      ...initial,
      payorName: "  Aetna Inc ",
      implantMarkup: "15",
    })
    expect(payload).toEqual({ payorName: "Aetna Inc", implantMarkup: 15 })
    const parsed = adminUpdatePayorContractSchema.parse(payload)
    expect(Object.keys(parsed).sort()).toEqual(["implantMarkup", "payorName"])
  })

  it("treats whitespace-only and equivalent-number edits as unchanged", () => {
    const initial = payorContractEditInitial(DETAIL)
    expect(
      payorContractEditPayload(initial, {
        ...initial,
        payorName: " Aetna ",
        contractNumber: "A-1 ",
        implantMarkup: "12.50",
      }),
    ).toEqual({})
  })

  it("sends a changed status, date, switch or note on its own", () => {
    const initial = payorContractEditInitial(DETAIL)
    expect(
      payorContractEditPayload(initial, {
        ...initial,
        status: "expired",
        expirationDate: "2026-12-31",
        implantPassthrough: true,
        notes: "renewed",
      }),
    ).toEqual({
      status: "expired",
      expirationDate: "2026-12-31",
      implantPassthrough: true,
      notes: "renewed",
    })
  })

  it("never sends rates or facility", () => {
    const initial = payorContractEditInitial(DETAIL)
    const payload = payorContractEditPayload(initial, {
      ...initial,
      payorName: "Other",
    })
    expect(payload).not.toHaveProperty("cptRates")
    expect(payload).not.toHaveProperty("grouperRates")
    expect(payload).not.toHaveProperty("facilityId")
  })

  it("a non-numeric markup is rejected by the schema, not silently written", () => {
    const initial = payorContractEditInitial(DETAIL)
    const payload = payorContractEditPayload(initial, {
      ...initial,
      implantMarkup: "abc",
    })
    expect(adminUpdatePayorContractSchema.safeParse(payload).success).toBe(false)
  })
})

describe("payor contract table wires the Edit button", () => {
  const table = readFileSync(
    path.resolve(__dirname, "../payor-contract-table.tsx"),
    "utf8",
  )
  const dialog = readFileSync(
    path.resolve(__dirname, "../payor-contract-edit-dialog.tsx"),
    "utf8",
  )

  it("opens the edit dialog for the clicked row", () => {
    expect(table).toMatch(/onClick=\{\(\) => setEditing\(contract\)\}/)
    expect(table).toMatch(/<PayorContractEditDialog/)
  })

  it("saves through the validated action, loads the detail, and toasts errors", () => {
    expect(dialog).toMatch(/updatePayorContract\(/)
    expect(dialog).toMatch(/queryKeys\.admin\.payorContractDetail\(contract\.id\)/)
    expect(dialog).toMatch(/queryKeys\.admin\.payorContracts\(\)/)
    expect(dialog).toMatch(/toast\.error\(`Could not update payor contract: \$\{clientErrorMessage\(err, "unexpected error"\)\}`\)/)
  })

  it("refetches the detail on open and only builds the form from data fetched after mount", () => {
    expect(dialog).toMatch(/refetchOnMount: "always"/)
    expect(dialog).toMatch(/detail && isFetchedAfterMount \?/)
    expect(dialog).toMatch(/payorContractEditPayload\(baseline, form\)/)
    expect(dialog).toMatch(/hasChanges &&/)
  })
})
