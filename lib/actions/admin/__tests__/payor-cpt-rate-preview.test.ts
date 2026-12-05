import { describe, it, expect, vi, beforeEach } from "vitest"
import ExcelJS from "exceljs"

const { requireAdminMock, findUnique, boundedSpy } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  findUnique: vi.fn(),
  boundedSpy: vi.fn(),
}))

vi.mock("@/lib/actions/auth", () => ({ requireAdmin: requireAdminMock }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("@/lib/db", () => ({
  prisma: {
    payorContract: {
      findUnique,
      update: () => {
        throw new Error("preview must not write")
      },
    },
    $transaction: () => {
      throw new Error("preview must not open a transaction")
    },
  },
}))
vi.mock("@/lib/xlsx/parse-xlsx-bounded", async () => {
  const actual = await vi.importActual<typeof import("@/lib/xlsx/parse-xlsx-bounded")>(
    "@/lib/xlsx/parse-xlsx-bounded",
  )
  return {
    ...actual,
    parseXlsxMatrixBounded: (...args: Parameters<typeof actual.parseXlsxMatrixBounded>) => {
      boundedSpy()
      return actual.parseXlsxMatrixBounded(...args)
    },
  }
})

import { previewCPTRateFile } from "@/lib/actions/admin/payor-contracts"

function formWith(file: File): FormData {
  const form = new FormData()
  form.append("file", file)
  return form
}

async function xlsxFile(rows: (string | number | Date)[][], name = "rates.xlsx"): Promise<File> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Rates")
  for (const r of rows) ws.addRow(r)
  const buf = await wb.xlsx.writeBuffer()
  return new File([new Uint8Array(buf as ArrayBuffer)], name)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  requireAdminMock.mockResolvedValue({ user: { id: "admin-1" } })
  findUnique.mockResolvedValue({
    cptRates: [{ cptCode: "29881", rate: 900 }, { cptCode: "11111", rate: 5 }],
  })
})

describe("previewCPTRateFile", () => {
  it("is admin-only and reads nothing for a non-admin", async () => {
    requireAdminMock.mockRejectedValue(new Error("forbidden"))
    const res = await previewCPTRateFile("pc-1", formWith(new File(["CPT,Rate\n1,2"], "r.csv")))
    expect(res).toMatchObject({ ok: false, error: "forbidden" })
    expect(findUnique).not.toHaveBeenCalled()
  })

  it("previews a CSV with add / replace counts against the stored rates and writes nothing", async () => {
    const csv = "CPT Code,Description,Rate\n29881,Knee scope,1200\n27447,Total knee,18000\n,missing,1\n"
    const res = await previewCPTRateFile("pc-1", formWith(new File([csv], "rates.csv")))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data).toMatchObject({
      fileName: "rates.csv",
      existingTotal: 2,
      wouldAdd: 1,
      wouldReplace: 1,
      skippedCount: 1,
    })
    expect(res.data.rates.map((r) => r.cptCode)).toEqual(["29881", "27447"])
    expect(boundedSpy).not.toHaveBeenCalled()
  })

  it("parses .xlsx through parseXlsxMatrixBounded, including date cells", async () => {
    const file = await xlsxFile([
      ["CPT", "Rate", "Effective Date"],
      ["29881", 1300, new Date(Date.UTC(2026, 0, 1))],
    ])
    const res = await previewCPTRateFile("pc-1", formWith(file))
    expect(boundedSpy).toHaveBeenCalledTimes(1)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.rates).toEqual([{ cptCode: "29881", rate: 1300, effectiveDate: "2026-01-01" }])
    expect(res.data.wouldAdd).toBe(1)
  })

  it("refuses legacy .xls, other types, oversize files and a missing file", async () => {
    const xls = await previewCPTRateFile("pc-1", formWith(new File(["x"], "rates.xls")))
    expect(xls).toMatchObject({ ok: false, error: expect.stringMatching(/\.xlsx/) })
    const pdf = await previewCPTRateFile("pc-1", formWith(new File(["x"], "rates.pdf")))
    expect(pdf.ok).toBe(false)
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.csv")
    expect(await previewCPTRateFile("pc-1", formWith(big))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/at most 5 MB/),
    })
    expect((await previewCPTRateFile("pc-1", new FormData())).ok).toBe(false)
    expect(findUnique).not.toHaveBeenCalled()
  })

  it("keeps a quoted multi-line description in its row, so the effective date is not lost", async () => {
    const csv = 'CPT,Description,Rate,Effective Date\n29881,"Knee scope\nwith meniscectomy",1200,2026-02-01\n27447,Total knee,18000,2026-02-01\n'
    const res = await previewCPTRateFile("pc-1", formWith(new File([csv], "rates.csv")))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.skippedCount).toBe(0)
    expect(res.data.rates).toEqual([
      { cptCode: "29881", rate: 1200, description: "Knee scope with meniscectomy", effectiveDate: "2026-02-01" },
      { cptCode: "27447", rate: 18000, description: "Total knee", effectiveDate: "2026-02-01" },
    ])
  })

  it("refuses a CSV whose quoted field is never closed", async () => {
    const csv = 'CPT,Description,Rate\n29881,"Knee scope,1200\n27447,Total knee,18000\n'
    const res = await previewCPTRateFile("pc-1", formWith(new File([csv], "rates.csv")))
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/never closed/) })
  })

  it("returns a readable error when the columns cannot be found", async () => {
    const res = await previewCPTRateFile("pc-1", formWith(new File(["Item,Price\nA,1"], "r.csv")))
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/CPT code column/) })
  })

  it("reports a missing contract", async () => {
    findUnique.mockResolvedValue(null)
    const res = await previewCPTRateFile("pc-x", formWith(new File(["CPT,Rate\n1,2"], "r.csv")))
    expect(res).toMatchObject({ ok: false, error: "Payor contract not found" })
  })
})
