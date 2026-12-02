import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import {
  payorContractEditInitial,
  payorContractEditPayload,
} from "@/components/admin/payor-contract-edit-dialog"
import { adminUpdatePayorContractSchema } from "@/lib/validators/payor-contracts"

const ROW = {
  id: "pc-1",
  payorName: "Aetna",
  payorType: "medicare_advantage",
  contractNumber: "A-1",
  facilityId: "fac-1",
  facilityName: "Lighthouse Surgical Center",
  effectiveDate: "2024-01-01T00:00:00.000Z",
  expirationDate: "2025-12-31T00:00:00.000Z",
  status: "expired",
  storedStatus: "active",
  cptRateCount: 12,
  grouperRateCount: 0,
  uploadedAt: "2024-01-01T00:00:00.000Z",
}

const DETAIL = {
  id: "pc-1",
  payorName: "Aetna",
  facilityName: "Lighthouse Surgical Center",
  cptRates: [{ cptCode: "29881", rate: 1 }],
  grouperRates: [],
  multiProcedureRule: null,
  implantPassthrough: false,
  implantMarkup: 12.5,
  notes: null,
}

describe("payor contract edit form", () => {
  it("starts from the stored values, not the date-derived status", () => {
    expect(payorContractEditInitial(ROW, DETAIL)).toEqual({
      payorName: "Aetna",
      payorType: "medicare_advantage",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: "2024-01-01",
      expirationDate: "2025-12-31",
      implantPassthrough: false,
      implantMarkup: "12.5",
      notes: "",
    })
  })

  it("sends only fields the admin update schema allows, never rates or facility", () => {
    const payload = payorContractEditPayload({
      ...payorContractEditInitial(ROW, DETAIL),
      payorName: "  Aetna Inc ",
      implantMarkup: "15",
    })
    expect(payload).not.toHaveProperty("cptRates")
    expect(payload).not.toHaveProperty("grouperRates")
    expect(payload).not.toHaveProperty("facilityId")
    expect(payload.payorName).toBe("Aetna Inc")
    expect(payload.implantMarkup).toBe(15)
    const parsed = adminUpdatePayorContractSchema.parse(payload)
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(payload).sort())
  })

  it("a non-numeric markup is rejected by the schema, not silently written", () => {
    const payload = payorContractEditPayload({
      ...payorContractEditInitial(ROW, DETAIL),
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
    expect(dialog).toMatch(/toast\.error\(`Could not update payor contract: \$\{err\.message\}`\)/)
  })
})
