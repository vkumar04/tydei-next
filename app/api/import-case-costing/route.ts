import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import {
  MB,
  MULTIPART_OVERHEAD_BYTES,
  MalformedBodyError,
  malformedBodyResponse,
  readFormDataWithin,
} from "@/lib/api/bounded-body"
import {
  ingestCaseDataCSV,
  ingestCaseProceduresCSV,
  ingestCaseSuppliesCSV,
} from "@/lib/actions/imports/case-costing-import"
import { denyCrossOrigin } from "@/lib/api/request-guards"

const MAX_FILE_SIZE = 50 * MB

const INGESTERS = {
  case_data: ingestCaseDataCSV,
  case_procedures: ingestCaseProceduresCSV,
  case_supplies: ingestCaseSuppliesCSV,
} as const

type CaseCostingKind = keyof typeof INGESTERS

function isKind(value: unknown): value is CaseCostingKind {
  return typeof value === "string" && Object.hasOwn(INGESTERS, value)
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
      `import-case-costing:${session.user.id}`,
      20,
      60_000,
    )
    if (!success) {
      return NextResponse.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 },
      )
    }

    const body = await readFormDataWithin(request, MAX_FILE_SIZE + MULTIPART_OVERHEAD_BYTES)
    if (!body.ok) return body.response
    const file = body.value.get("file")
    const kind = body.value.get("kind")

    if (!isKind(kind)) {
      return NextResponse.json({ error: "Unknown case-costing file kind" }, { status: 400 })
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 })
    }
    if (file.size > MAX_FILE_SIZE) {
      const mb = (file.size / MB).toFixed(1)
      return NextResponse.json(
        { error: `File is ${mb}MB; max is 50MB. Split the export into smaller date ranges.` },
        { status: 413 },
      )
    }

    const result = await INGESTERS[kind](await file.text(), file.name)
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-case-costing]", error)
    return NextResponse.json({ error: "Case costing import failed" }, { status: 500 })
  }
}
