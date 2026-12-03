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
import { importContractPricingSafe } from "@/lib/actions/pricing-files"
import { denyCrossOrigin, denyUnlessJson } from "@/lib/api/request-guards"

const MAX_BODY_BYTES = 100 * MB

const optionalNumber = z
  .number()
  .nullable()
  .optional()
  .transform((v) => (v === null ? undefined : v))

const itemSchema = z.object({
  vendorItemNo: z.string(),
  description: z.string().optional(),
  category: z.string().optional(),
  unitPrice: z
    .number()
    .nullable()
    .transform((v) => (v === null ? Number.NaN : v)),
  listPrice: optionalNumber,
  uom: z.string().optional(),
  effectiveDate: z.string().optional(),
  expirationDate: z.string().optional(),
  carveOutPercent: optionalNumber,
})

const payloadSchema = z.object({
  contractId: z.string().min(1),
  items: z.array(itemSchema).min(1),
  categoryRemap: z.record(z.string(), z.string()).optional(),
  mode: z.enum(["replace", "merge"]).default("replace"),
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

    const { success, retryAfterMs } = rateLimit(
      `import-contract-pricing:${session.user.id}`,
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
      return NextResponse.json({ error: "Invalid contract pricing payload" }, { status: 400 })
    }

    const { mode, ...payload } = parsed.data
    const result = await importContractPricingSafe({
      ...payload,
      mode: mode === "merge" ? "append" : "replace",
    })
    return NextResponse.json(result)
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MalformedBodyError) return malformedBodyResponse(error)
    console.error("[/api/import-contract-pricing]", error)
    return NextResponse.json({ error: "Contract pricing import failed" }, { status: 500 })
  }
}
