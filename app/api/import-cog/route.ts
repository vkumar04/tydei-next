import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { ZodError } from "zod"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import {
  MB,
  MULTIPART_OVERHEAD_BYTES,
  MalformedBodyError,
  malformedBodyResponse,
  readFormDataWithin,
  readJsonWithin,
} from "@/lib/api/bounded-body"
import { bulkImportCOGRecords } from "@/lib/actions/cog-import"
import { ingestCOGRecordsRows } from "@/lib/actions/imports/cog-csv-import"
import { parseXlsxBufferToRows } from "@/lib/actions/imports/shared"
import { bulkImportSchema } from "@/lib/validators/cog-records"
import { XlsxLimitError } from "@/lib/xlsx/parse-xlsx-bounded"
import { CsvLimitError, parseCsvTextBounded } from "@/lib/csv/parse-csv-bounded"
import { denyCrossOrigin } from "@/lib/api/request-guards"

const MAX_FILE_SIZE = 100 * MB
const MAX_RECORDS_JSON_BYTES = 100 * MB

async function importMappedRecords(request: Request) {
  const body = await readJsonWithin(request, MAX_RECORDS_JSON_BYTES)
  if (!body.ok) return body.response
  const parsed = bulkImportSchema.safeParse(body.value)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid COG import payload", issues: parsed.error.issues.slice(0, 5) },
      { status: 400 },
    )
  }
  const result = await bulkImportCOGRecords(parsed.data)
  return NextResponse.json(result)
}

async function importFile(request: Request) {
  const body = await readFormDataWithin(request, MAX_FILE_SIZE + MULTIPART_OVERHEAD_BYTES)
  if (!body.ok) return body.response
  const file = body.value.get("file")

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 })
  }

  if (file.size > MAX_FILE_SIZE) {
    const mb = (file.size / MB).toFixed(1)
    return NextResponse.json(
      {
        error: `File is ${mb}MB; max is 100MB. Split the workbook into multiple sheets/files, or export each tab as a separate .csv.`,
      },
      { status: 400 },
    )
  }

  const lowerName = file.name.toLowerCase()
  let rows: Record<string, string>[] = []

  if (lowerName.endsWith(".xlsx")) {
    const arrayBuffer = await file.arrayBuffer()
    const parsed = await parseXlsxBufferToRows(Buffer.from(arrayBuffer))
    if (parsed.headers.length === 0) {
      return NextResponse.json({ error: "No sheets found in file" }, { status: 400 })
    }
    rows = parsed.rows
  } else if (lowerName.endsWith(".csv")) {
    const text = await file.text()
    const parsed = parseCsvTextBounded(text)
    if (parsed.rows.length === 0) {
      return NextResponse.json({ error: "CSV has no data rows" }, { status: 400 })
    }
    rows = parsed.rows
  } else {
    return NextResponse.json(
      { error: "Only .xlsx and .csv files are supported" },
      { status: 400 },
    )
  }

  if (rows.length === 0) {
    return NextResponse.json({ error: "File contains no data rows" }, { status: 400 })
  }

  const result = await ingestCOGRecordsRows(rows, file.name)
  return NextResponse.json(result)
}

export async function POST(request: Request) {
  try {
    const crossOrigin = denyCrossOrigin(request)
    if (crossOrigin) return crossOrigin
    const session = await getActiveSession(await getHeaders())
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessPortalWriter(session.user.id, "facility")
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(
      `import-cog:${session.user.id}`,
      10,
      60_000,
    )
    if (!success) {
      return NextResponse.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 },
      )
    }

    const contentType = request.headers.get("content-type") ?? ""
    if (contentType.includes("application/json")) {
      return await importMappedRecords(request)
    }
    return await importFile(request)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-cog]", error)
    if (error instanceof XlsxLimitError || error instanceof CsvLimitError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: "Invalid COG import payload" }, { status: 400 })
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
    return NextResponse.json({ error: "Import failed" }, { status: 500 })
  }
}
