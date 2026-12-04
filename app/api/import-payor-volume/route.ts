import { importErrorMessage } from "@/lib/imports/import-validation-error"
import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import { ingestPayorVolumeRows } from "@/lib/actions/payor-volume"
import { parseXlsxBufferToRows } from "@/lib/actions/imports/shared"
import { XlsxLimitError } from "@/lib/xlsx/parse-xlsx-bounded"
import { CsvLimitError, parseCsvTextBounded } from "@/lib/csv/parse-csv-bounded"
import { MB, MULTIPART_OVERHEAD_BYTES, readFormDataWithin } from "@/lib/api/bounded-body"
import { denyCrossOrigin } from "@/lib/api/request-guards"

const MAX_CSV_DATA_ROWS = 50_000
const MAX_CSV_COLUMNS = 64

export async function POST(request: Request) {
  try {
    const crossOrigin = denyCrossOrigin(request)
    if (crossOrigin) return crossOrigin
    const session = await getActiveSession(await getHeaders())
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessPortalWriter(session.user.id, "vendor")
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(
      `import-payor-volume:${session.user.id}`,
      10,
      60_000,
    )
    if (!success) {
      return NextResponse.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 },
      )
    }

    const upload = await readFormDataWithin(request, 20 * MB + MULTIPART_OVERHEAD_BYTES)
    if (!upload.ok) return upload.response
    const formData = upload.value
    const file = formData.get("file") as File | null
    const facilityId = formData.get("facilityId")
    const adhocName = formData.get("adhocName")
    const vendorDivisionId = formData.get("vendorDivisionId")

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 })
    }

    const MAX_FILE_SIZE = 20 * 1024 * 1024
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File is too large; payor volume files should be under 20MB." },
        { status: 400 },
      )
    }

    const lowerName = file.name.toLowerCase()
    let rows: Record<string, string>[] = []

    if (lowerName.endsWith(".xlsx")) {
      const arrayBuffer = await file.arrayBuffer()
      const parsed = await parseXlsxBufferToRows(Buffer.from(arrayBuffer))
      if (parsed.headers.length === 0) {
        return NextResponse.json(
          { error: "No sheets found in file" },
          { status: 400 },
        )
      }
      rows = parsed.rows
    } else if (lowerName.endsWith(".csv")) {
      const text = await file.text()
      const parsed = parseCsvTextBounded(text, {
        maxRows: MAX_CSV_DATA_ROWS,
        maxColumns: MAX_CSV_COLUMNS,
      })
      if (parsed.rows.length === 0) {
        return NextResponse.json(
          { error: "CSV has no data rows" },
          { status: 400 },
        )
      }
      rows = parsed.rows
    } else {
      return NextResponse.json(
        { error: "Only .xlsx and .csv files are supported" },
        { status: 400 },
      )
    }

    if (rows.length === 0) {
      return NextResponse.json(
        { error: "File contains no data rows" },
        { status: 400 },
      )
    }

    const result = await ingestPayorVolumeRows(rows, {
      fileName: file.name,
      facilityId: typeof facilityId === "string" && facilityId ? facilityId : undefined,
      adhocName:
        typeof adhocName === "string" && adhocName.trim()
          ? adhocName.trim()
          : undefined,
      vendorDivisionId:
        typeof vendorDivisionId === "string" && vendorDivisionId
          ? vendorDivisionId
          : undefined,
    })
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    console.error("[/api/import-payor-volume]", error)
    if (error instanceof XlsxLimitError || error instanceof CsvLimitError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    const message = error instanceof Error ? error.message : "Failed to import"
    if (message.includes("end of central directory")) {
      return NextResponse.json(
        {
          error:
            "This file doesn't look like a valid .xlsx workbook. If it's a CSV, rename the extension to .csv and re-upload.",
        },
        { status: 400 },
      )
    }
    const userMessage = importErrorMessage(error)
    if (userMessage) {
      return NextResponse.json({ error: userMessage }, { status: 400 })
    }
    return NextResponse.json({ error: "Import failed" }, { status: 500 })
  }
}
