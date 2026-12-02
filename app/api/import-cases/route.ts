import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { z } from "zod"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import { denyCrossOrigin, denyUnlessJson } from "@/lib/api/request-guards"
import {
  MB,
  MalformedBodyError,
  malformedBodyResponse,
  readJsonWithin,
} from "@/lib/api/bounded-body"
import { importCases } from "@/lib/actions/cases"
import { caseInputSchema } from "@/lib/validators/cases"

const MAX_BODY_BYTES = 50 * MB

const payloadSchema = z.object({
  facilityId: z.string().optional(),
  cases: z
    .array(caseInputSchema.extend({ totalSpend: z.number(), totalReimbursement: z.number().optional() }))
    .min(1),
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

    const denied = await denyUnlessPortalWriter(session.user.id, "facility")
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(`import-cases:${session.user.id}`, 10, 60_000)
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
      const issue = parsed.error.issues[0]
      const where = issue ? issue.path.join(".") : ""
      return NextResponse.json(
        { error: `Invalid case import payload${where ? ` at ${where}` : ""}: ${issue?.message ?? "unknown"}` },
        { status: 400 },
      )
    }

    const result = await importCases(parsed.data)
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-cases]", error)
    return NextResponse.json({ error: "Case import failed" }, { status: 500 })
  }
}
