import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import * as XLSX from "xlsx"
import { rateLimit } from "@/lib/rate-limit"
import { matrixToHeadersAndRows } from "@/lib/utils/tabular/detect-headers"
import {
  parseXlsxMatrixBounded,
  XlsxLimitError,
} from "@/lib/xlsx/parse-xlsx-bounded"
import { denyUnlessWriter } from "@/lib/api/import-route-auth"
import { MB, MULTIPART_OVERHEAD_BYTES, readFormDataWithin } from "@/lib/api/bounded-body"

export async function POST(request: Request) {
  try {
    const session = await getActiveSession(await getHeaders())
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessWriter(session.user.id)
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(`parse-file:${session.user.id}`, 30, 60_000)
    if (!success) {
      return NextResponse.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 }
      )
    }

    const upload = await readFormDataWithin(request, 100 * MB + MULTIPART_OVERHEAD_BYTES)
    if (!upload.ok) return upload.response
    const formData = upload.value
    const file = formData.get("file") as File | null

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 })
    }

    const MAX_FILE_SIZE = 100 * 1024 * 1024
    if (file.size > MAX_FILE_SIZE) {
      const mb = (file.size / (1024 * 1024)).toFixed(1)
      return NextResponse.json(
        {
          error: `File is ${mb}MB; max is 100MB. Split the workbook into multiple sheets/files, or export each tab as a separate .csv.`,
        },
        { status: 400 },
      )
    }

    const arrayBuffer = await file.arrayBuffer()
    const lowerName = file.name.toLowerCase()
    const isLegacyXls =
      lowerName.endsWith(".xls") && !lowerName.endsWith(".xlsx")

    function coerceCellToString(v: unknown): string {
      if (v == null) return ""
      if (typeof v === "string") return v
      if (typeof v === "number" || typeof v === "boolean") return String(v)
      if (v instanceof Date) return v.toISOString()
      if (typeof v === "object") {
        const o = v as Record<string, unknown>
        if (typeof o.text === "string") return o.text
        if (Array.isArray(o.richText)) {
          return o.richText
            .map((r) => {
              if (r && typeof r === "object" && typeof (r as Record<string, unknown>).text === "string") {
                return (r as { text: string }).text
              }
              return ""
            })
            .join("")
        }
        if (o.formula != null && "result" in o) {
          return coerceCellToString((o as { result: unknown }).result)
        }
        if (typeof o.error === "string") return ""
      }
      return ""
    }

    let matrix: string[][]

    if (isLegacyXls) {
      const workbook = XLSX.read(Buffer.from(arrayBuffer), { type: "buffer" })
      const firstSheetName = workbook.SheetNames[0]
      if (!firstSheetName) {
        return NextResponse.json(
          { error: "No sheets found in file" },
          { status: 400 },
        )
      }
      const sheet = workbook.Sheets[firstSheetName]
      if (!sheet) {
        return NextResponse.json(
          { error: "First sheet is empty" },
          { status: 400 },
        )
      }
      const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: "",
        raw: false,
      })
      const XLS_MAX_ROWS = 1_048_576
      const XLS_MAX_CELLS = 20_000_000
      if (raw.length > XLS_MAX_ROWS) {
        throw new XlsxLimitError(
          `Spreadsheet exceeds the maximum of ${XLS_MAX_ROWS.toLocaleString()} rows.`,
        )
      }
      let xlsCellCount = 0
      for (const row of raw) xlsCellCount += row?.length ?? 0
      if (xlsCellCount > XLS_MAX_CELLS) {
        throw new XlsxLimitError(
          `Spreadsheet exceeds the maximum of ${XLS_MAX_CELLS.toLocaleString()} cells.`,
        )
      }
      matrix = raw.map((row) =>
        (row ?? []).map((v) => coerceCellToString(v).trim()),
      )
    } else {
      matrix = await parseXlsxMatrixBounded(Buffer.from(arrayBuffer), (v) =>
        coerceCellToString(v).trim(),
      )
    }

    let detected: ReturnType<typeof matrixToHeadersAndRows>
    try {
      detected = matrixToHeadersAndRows(matrix)
    } catch (detectError) {
      const detectMsg =
        detectError instanceof Error
          ? detectError.message
          : "Failed to parse file"
      return NextResponse.json({ error: detectMsg }, { status: 400 })
    }

    return NextResponse.json({
      headers: detected.headers,
      rows: detected.rows,
      headerRowIndex: detected.headerRowIndex,
    })
  } catch (error) {
    console.error("Parse file error:", error)
    if (error instanceof XlsxLimitError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    const message = error instanceof Error ? error.message : ""
    if (message.includes("end of central directory")) {
      return NextResponse.json(
        {
          error:
            "This file doesn't look like a valid .xlsx workbook. If it's a CSV, rename the extension to .csv and re-upload.",
        },
        { status: 400 },
      )
    }
    return NextResponse.json(
      { error: "Failed to parse file" },
      { status: 500 }
    )
  }
}
