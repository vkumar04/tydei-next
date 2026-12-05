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
import { z } from "zod"
import {
  createPendingContract,
  savePendingContractDraft,
} from "@/lib/actions/pending-contracts"
import {
  MAX_SUBMISSION_FACILITIES,
  createPendingContractSchema,
  draftPendingContractSchema,
} from "@/lib/validators/pending-contracts"
import { denyCrossOrigin, denyUnlessJson } from "@/lib/api/request-guards"
import { UserFacingError, zodIssueMessage } from "@/lib/action-result"

const MAX_BODY_BYTES = 50 * MB

const payloadSchema = z.object({
  submission: createPendingContractSchema,
  targets: z
    .array(
      z.object({
        facilityId: z.string().min(1).optional(),
        facilityName: z.string().optional(),
      }),
    )
    .min(1)
    .max(MAX_SUBMISSION_FACILITIES),
})

const draftPayloadSchema = z.object({
  draft: z.literal(true),
  submission: draftPendingContractSchema,
})

type TargetResult =
  | { status: "fulfilled"; value: Awaited<ReturnType<typeof createPendingContract>> }
  | { status: "rejected"; reason: string }

function userFacingMessage(error: unknown): string {
  if (error instanceof UserFacingError) return error.message
  if (error instanceof Error && Object.getPrototypeOf(error) === Error.prototype) {
    return error.message
  }
  return "Contract submission failed"
}

function isDraftRequest(value: unknown): boolean {
  return typeof value === "object" && value !== null && (value as { draft?: unknown }).draft === true
}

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
    if (isDraftRequest(body.value)) {
      const draft = draftPayloadSchema.safeParse(body.value)
      if (!draft.success) {
        return NextResponse.json(
          { error: `Invalid contract draft: ${zodIssueMessage(draft.error)}` },
          { status: 400 },
        )
      }
      const saved = await savePendingContractDraft(draft.data.submission)
      if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 })
      return NextResponse.json({ draft: saved.data })
    }
    const parsed = payloadSchema.safeParse(body.value)
    if (!parsed.success) {
      return NextResponse.json(
        { error: `Invalid contract submission: ${zodIssueMessage(parsed.error)}` },
        { status: 400 },
      )
    }

    const seen = new Set<string>()
    const results: TargetResult[] = []
    for (const target of parsed.data.targets) {
      const key = target.facilityId
        ? `facility:${target.facilityId}`
        : `standalone:${target.facilityName?.trim().toLowerCase() ?? ""}`
      if (seen.has(key)) {
        results.push({ status: "rejected", reason: "Duplicate facility in this submission" })
        continue
      }
      seen.add(key)
      try {
        const value = await createPendingContract({
          ...parsed.data.submission,
          facilityId: target.facilityId,
          facilityName: target.facilityName,
        })
        results.push({ status: "fulfilled", value })
      } catch (error) {
        unstable_rethrow(error)
        console.error("[/api/import-pending-contract]", error, { facilityId: target.facilityId })
        results.push({ status: "rejected", reason: userFacingMessage(error) })
      }
    }
    return NextResponse.json({ results })
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-pending-contract]", error)
    return NextResponse.json({ error: "Contract submission failed" }, { status: 500 })
  }
}
