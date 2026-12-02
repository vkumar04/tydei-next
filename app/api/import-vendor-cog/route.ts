import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { z } from "zod"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import {
  MB,
  MalformedBodyError,
  malformedBodyResponse,
  readJsonWithin,
} from "@/lib/api/bounded-body"
import { bulkImportVendorCogRecords } from "@/lib/actions/imports/vendor-cog-import"
import { denyCrossOrigin, denyUnlessJson } from "@/lib/api/request-guards"

const MAX_BODY_BYTES = 100 * MB

const payloadSchema = z.object({
  rows: z.array(z.record(z.string(), z.string())),
  opts: z
    .object({
      mapping: z.record(z.string(), z.string().nullable()).optional(),
      vendorDivisionId: z.string().nullable().optional(),
      fileName: z.string().optional(),
    })
    .optional(),
})

export async function POST(request: Request) {
  try {
    const crossOrigin = denyCrossOrigin(request)
    if (crossOrigin) return crossOrigin
    const notJson = denyUnlessJson(request)
    if (notJson) return notJson
    const session = await getActiveSession(await getHeaders())
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessPortalWriter(session.user.id, "vendor")
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(
      `import-vendor-cog:${session.user.id}`,
      10,
      60_000,
    )
    if (!success) {
      return NextResponse.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 },
      )
    }

    const body = await readJsonWithin(request, MAX_BODY_BYTES)
    if (!body.ok) return body.response
    const parsed = payloadSchema.safeParse(body.value)
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid vendor COG import payload" }, { status: 400 })
    }

    const result = await bulkImportVendorCogRecords(parsed.data.rows, parsed.data.opts ?? {})
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-vendor-cog]", error)
    return NextResponse.json({ error: "Vendor COG import failed" }, { status: 500 })
  }
}
