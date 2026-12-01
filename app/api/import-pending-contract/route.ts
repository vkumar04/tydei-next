import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { auth } from "@/lib/auth-server"
import { rateLimit } from "@/lib/rate-limit"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import {
  MB,
  MalformedBodyError,
  malformedBodyResponse,
  readJsonWithin,
} from "@/lib/api/bounded-body"
import { createPendingContract } from "@/lib/actions/pending-contracts"
import { createPendingContractSchema } from "@/lib/validators/pending-contracts"

const MAX_BODY_BYTES = 50 * MB

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: await getHeaders() })
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessPortalWriter(session.user.id, "vendor")
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(
      `import-pending-contract:${session.user.id}`,
      20,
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
    const parsed = createPendingContractSchema.safeParse(body.value)
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid contract submission" }, { status: 400 })
    }

    const result = await createPendingContract(parsed.data)
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-pending-contract]", error)
    return NextResponse.json({ error: "Contract submission failed" }, { status: 500 })
  }
}
