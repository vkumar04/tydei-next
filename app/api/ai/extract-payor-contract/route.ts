import { generateText } from "ai"
import {
  generateStructured,
  withCacheControl,
} from "@/lib/ai/generate-structured"
import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { claudeModel } from "@/lib/ai/config"
import { extractedPayorContractSchema, type ExtractedPayorContractData } from "@/lib/ai/schemas"
import { uploadFile } from "@/lib/storage"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { recordClaudeUsage } from "@/lib/ai/record-usage"
import { denyUnlessPortalWriter } from "@/lib/api/import-route-auth"
import { MULTIPART_OVERHEAD_BYTES, readFormDataWithin } from "@/lib/api/bounded-body"

const MAX_BYTES = 25 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const session = await getActiveSession(await headers())
    if (!session) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { success, retryAfterMs } = rateLimit(`ai-extract-payor:${session.user.id}`, 10, 60_000)
    if (!success) {
      return Response.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 }
      )
    }

    const denied = await denyUnlessPortalWriter(session.user.id, "facility")
    if (denied) return denied

    const contentLength = request.headers.get("content-length")
    if (contentLength && parseInt(contentLength) > MAX_BYTES) {
      return Response.json(
        { error: "File too large. Maximum size is 25MB." },
        { status: 413 },
      )
    }

    const upload = await readFormDataWithin(request, MAX_BYTES + MULTIPART_OVERHEAD_BYTES)
    if (!upload.ok) return upload.response
    const formData = upload.value
    const file = formData.get("file") as File | null

    if (!file) {
      return Response.json({ error: "No file provided" }, { status: 400 })
    }

    if (file.size > MAX_BYTES) {
      return Response.json(
        { error: "File too large. Maximum size is 25MB." },
        { status: 413 },
      )
    }

    const arrayBuffer = await file.arrayBuffer()
    const fileData = new Uint8Array(arrayBuffer)

    const userId = session.user.id
    const timestamp = Date.now()
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_")
    const s3Key = `payor-contracts/${userId}/${timestamp}-${crypto.randomUUID().slice(0, 8)}-${safeName}`
    await uploadFile(s3Key, fileData, file.type || "application/octet-stream")

    const isPDF = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    const mediaType = isPDF ? "application/pdf" : "text/plain"

    const extraction = await generateText({
      model: claudeModel,
      abortSignal: request.signal,
      maxOutputTokens: 8000,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Read this payor/insurance contract document carefully and extract ALL relevant information including:
- Payor/insurance carrier name
- Facility name
- Contract or agreement number
- Effective date and termination/expiration date (in YYYY-MM-DD format)
- ALL CPT code reimbursement rates (every CPT code with its dollar rate). IMPORTANT: many contracts list multiple rate columns per CPT, one for each contract year (e.g. "Rates Effective 6/1/2023 - 5/31/2024", "6/1/2024 - 5/31/2025", "6/1/2025 - 5/31/2026"). Capture EVERY year's rate for each CPT and note which effective period (start date) each rate belongs to.
- ALL grouper/case-based rates (group numbers with rates, including each effective year)
- Implant reimbursement policies (passthrough at cost, discount percentage, maximum amounts)
- Multi-procedure payment reduction rules (primary %, secondary %, additional %)
- Any other notable contract terms

Be thorough - extract EVERY CPT code and rate you can find. Return all information as detailed text.`,
              providerOptions: {
                anthropic: {
                  cacheControl: { type: "ephemeral" as const },
                },
              },
            },
            {
              type: "file",
              data: fileData,
              mediaType,
              ...withCacheControl(),
            },
          ],
        },
      ],
    })

    const extractedText = extraction.text
    if (!extractedText) {
      return Response.json({ error: "Could not read document" }, { status: 422 })
    }

    const result = await generateStructured({
      schema: extractedPayorContractSchema,
      actionName: "extract-payor-contract",
      abortSignal: request.signal,
      messages: [
        {
          role: "user",
          content: `Parse this payor contract information into structured data. Extract ALL CPT codes and their reimbursement rates. When a CPT has different rates for different contract years, emit a SEPARATE cptRates entry per year, each with that year's effectiveDate (the window start, YYYY-MM-DD). For dates use YYYY-MM-DD format. If a field is not clearly present, use null.

Return valid JSON only — no markdown fences.

Contract information:
${extractedText}`,
        },
      ],
    })

    let extracted: ExtractedPayorContractData | undefined
    try {
      extracted = result.output
    } catch {
      try {
        const cleaned = (result.text ?? "")
          .replace(/```json\n?/g, "")
          .replace(/```\n?/g, "")
          .trim()
        extracted = extractedPayorContractSchema.parse(JSON.parse(cleaned))
      } catch {
        return Response.json(
          { error: "Could not parse extracted data — the AI response did not match the expected format." },
          { status: 422 },
        )
      }
    }

    if (!extracted) {
      return Response.json({ error: "No data extracted" }, { status: 422 })
    }

    const fieldCount = Object.keys(extracted).filter(
      (k) => extracted[k as keyof typeof extracted] !== undefined && extracted[k as keyof typeof extracted] !== null
    ).length
    const confidence = Math.min(0.95, fieldCount / 10)

    try {
      const member = await prisma.member.findFirst({
        ...primaryMembershipOf(session.user.id),
        include: {
          organization: { include: { facility: true, vendor: true } },
        },
      })
      await recordClaudeUsage({
        facilityId: member?.organization?.facility?.id ?? null,
        vendorId: member?.organization?.vendor?.id ?? null,
        userId: session.user.id,
        userName: session.user.name ?? session.user.email ?? "Unknown",
        action: "full_contract_analysis",
        description: `Extracted payor contract from ${file.name.slice(0, 40)}`,
      })
    } catch (err) {
      console.error("[extract-payor-contract] usage-record failed", err, {
        userId: session.user.id,
      })
    }

    return Response.json({ extracted, confidence, s3Key })
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return new Response(null, { status: 499 })
    }
    console.error("Payor contract extraction error:", error)
    return Response.json({ error: "Extraction failed" }, { status: 500 })
  }
}
