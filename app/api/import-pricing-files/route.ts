import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import {
  MB,
  MalformedBodyError,
  malformedBodyResponse,
  readJsonWithin,
} from "@/lib/api/bounded-body"
import { bulkImportPricingFiles } from "@/lib/actions/pricing-files"
import { bulkImportPricingSchema } from "@/lib/validators/pricing-files"
import { denyCrossOrigin, denyUnlessJson } from "@/lib/api/request-guards"

const MAX_BODY_BYTES = 100 * MB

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

    const denied = await denyUnlessPortalWriter(session.user.id, "facility")
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(
      `import-pricing-files:${session.user.id}`,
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
    const parsed = bulkImportPricingSchema.safeParse(body.value)
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid pricing import payload" }, { status: 400 })
    }

    const result = await bulkImportPricingFiles(parsed.data)
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-pricing-files]", error)
    return NextResponse.json({ error: "Pricing import failed" }, { status: 500 })
  }
}
