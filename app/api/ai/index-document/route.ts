import { headers } from "next/headers"
import { z } from "zod"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { indexContractDocument } from "@/lib/actions/ai/document-index"

const indexBodySchema = z.object({
  documentId: z.string().min(1),
  rawText: z.string(),
})

export async function POST(request: Request) {
  const session = await getActiveSession(await headers())
  if (!session) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { success, retryAfterMs } = rateLimit(
    `ai-index-document:${session.user.id}`,
    10,
    60_000,
  )
  if (!success) {
    return Response.json(
      { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
      { status: 429 },
    )
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const parsed = indexBodySchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: "Invalid request body" }, { status: 400 })
  }

  try {
    const result = await indexContractDocument({
      documentId: parsed.data.documentId,
      rawText: parsed.data.rawText,
    })
    return Response.json(result)
  } catch (err) {
    console.error("[/api/ai/index-document] failed:", err)
    return Response.json({ error: "Indexing failed" }, { status: 500 })
  }
}
