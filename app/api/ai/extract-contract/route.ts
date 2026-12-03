import { NoObjectGeneratedError } from "ai"
import {
  generateStructured,
} from "@/lib/ai/generate-structured"
import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { claudeExtractionFallback, claudeExtractionModel } from "@/lib/ai/config"
import {
  extractedContractSchema,
  type ExtractedContractData,
} from "@/lib/ai/schemas"
import { uploadFile } from "@/lib/storage"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { recordContractExtractionUsage } from "@/lib/ai/record-extract-usage"

import { extractContractSingle } from "@/lib/ai/contract-extract-single"
import { checkContractExtractWithJev } from "@/lib/ai/jev-contract-check"
import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import {
  sanitizeCachedExtraction,
  sanitizeExtractedContract,
} from "@/lib/ai/sanitize-extracted-contract"
import {
  runChunkedExtraction,
  chunkBudgetUntil,
  extractionDeadline,
  reportPartialExtraction,
  MAX_PAGES_PER_CHUNK,
  FALLBACK_PAGES_PER_CHUNK,
} from "@/lib/ai/contract-extract-chunked"
import { denyUnlessWriter } from "@/lib/api/import-route-auth"
import { isRequestAborted } from "@/lib/ai/abort"
import { contractExtractionCacheKey } from "@/lib/ai/extraction-cache-key"
import { MULTIPART_OVERHEAD_BYTES, readFormDataWithin, readJsonWithin } from "@/lib/api/bounded-body"

export const maxDuration = 300

const MAX_BYTES = 25 * 1024 * 1024

export async function POST(request: Request) {
  const deadline = extractionDeadline()
  try {
    const session = await getActiveSession(await headers())
    if (!session) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const denied = await denyUnlessWriter(session.user.id)
    if (denied) return denied

    const { success, retryAfterMs } = rateLimit(`ai-extract:${session.user.id}`, 10, 60_000)
    if (!success) {
      return Response.json(
        { error: "Too many requests", retryAfter: Math.ceil(retryAfterMs / 1000) },
        { status: 429 }
      )
    }

    const contentLength = request.headers.get("content-length")
    if (contentLength && parseInt(contentLength) > MAX_BYTES) {
      return Response.json(
        {
          error: "File too large. Maximum size is 25MB.",
          details:
            "Please compress the PDF (most contracts compress 5-10x by re-saving without form/signing metadata) or split it into a main contract + Additional Documents.",
        },
        { status: 413 }
      )
    }

    const contentType = request.headers.get("content-type") ?? ""

    if (contentType.includes("application/json")) {
      const jsonUpload = await readJsonWithin(request, MAX_BYTES)
      if (!jsonUpload.ok) return jsonUpload.response
      const body = jsonUpload.value
      const text =
        body && typeof body === "object" && "text" in body && typeof body.text === "string"
          ? body.text
          : undefined
      if (!text || !text.trim()) {
        return Response.json({ error: "No text provided" }, { status: 400 })
      }

      let extracted: ExtractedContractData | undefined
      try {
        const structured = await generateStructured({
          schema: extractedContractSchema,
          outputMode: "plain",
          actionName: "extract-contract",
          primary: claudeExtractionModel,
          fallback: claudeExtractionFallback,
          abortSignal: request.signal,
          maxOutputTokens: 8000,
          messages: [
            {
              role: "user",
              content: `Parse this contract information into structured data. Be precise with numbers and dates.

CONTRACT TYPE RULES (choose the most specific match):
- "usage" = contract has rebate tiers based on spend thresholds or volume commitments.
- "capital" = purchase/lease of specific equipment (robots, imaging systems, etc.)
- "service" = service-level agreements, maintenance, consulting
- "tie_in" = bundled deals linking equipment purchase to supply commitments
- "grouped" = GPO/group purchasing organization contracts covering multiple vendors
- "pricing_only" = ONLY use this if the document is purely a price list with NO rebates

TIER EXTRACTION (CRITICAL): usage contracts ALMOST ALWAYS have tiered rebates.
If the text mentions phrases like "X% on the first $Y", "Z% above $Y", "tier 1/2/3",
"volume rebate: N units → X%", or any table of spend thresholds with percentages,
you MUST emit one row per tier inside terms[].tiers[]:
- tierNumber: 1 for the lowest, counting up.
- spendMin / spendMax: dollar thresholds (spendMin=0 on tier 1, spendMax may be null on the top tier).
- rebateType: "percent_of_spend" for percentages, "fixed_rebate" for flat $ amounts.
- rebateValue: the percentage number (3 for 3%) or the dollar amount.
Do NOT return an empty tiers array for a usage contract that clearly has a tier structure.

EVERGREEN: return expirationDate: null ONLY if the contract EXPLICITLY
auto-renews without affirmative action ("automatically renews", "remains
in effect until terminated"). A fixed-term contract with termination-
for-convenience or mutual-consent extensions is NOT evergreen — emit
the stated end date.

Return valid JSON only — no markdown fences.

Contract information:
${text.trim()}`,
            },
          ],
        })
        extracted = structured.output
      } catch (err) {
        if (isRequestAborted(err, request.signal)) {
          return new Response(null, { status: 499 })
        }
        if (!NoObjectGeneratedError.isInstance(err)) throw err
      }
      if (!extracted) {
        return Response.json(
          { error: "Could not parse extracted data." },
          { status: 422 }
        )
      }
      const sanitizedText = sanitizeExtractedContract(extracted)
      extracted = sanitizedText.extracted
      await recordContractExtractionUsage(session.user.id, session.user.name ?? session.user.email ?? "Unknown", `Extracted contract: ${extracted.contractName ?? "Untitled"}`, "[extract-contract]")
      const reviewWarnings = await checkContractExtractWithJev({
        extracted,
        text,
        signal: request.signal,
        logPrefix: "[extract-contract]",
      })
      return Response.json({
        extracted,
        confidence: 0.9,
        reviewWarnings: [...sanitizedText.warnings, ...reviewWarnings],
      })
    }

    let formData: FormData
    try {
      const upload = await readFormDataWithin(request, MAX_BYTES + MULTIPART_OVERHEAD_BYTES)
      if (!upload.ok) return upload.response
      formData = upload.value
    } catch (err) {
      console.error("[extract-contract] FormData parsing error:", err)
      return Response.json(
        {
          error: "Failed to read uploaded file",
          details: "The file may be too large or the upload was interrupted.",
        },
        { status: 400 }
      )
    }

    const file = formData.get("file") as File | null
    const userInstructions = (formData.get("userInstructions") as string | null)?.trim() || ""

    if (!file) {
      return Response.json({ error: "No file provided" }, { status: 400 })
    }

    if (file.size > MAX_BYTES) {
      return Response.json(
        {
          error: "File too large",
          details: `File is ${(file.size / (1024 * 1024)).toFixed(1)}MB. Maximum size is 25MB.`,
        },
        { status: 413 }
      )
    }

    let bytes: ArrayBuffer
    try {
      bytes = await file.arrayBuffer()
    } catch (err) {
      console.warn("[extract-contract] File read failed:", err)
      return Response.json(
        {
          error: "Could not read uploaded file",
          details: err instanceof Error ? err.message : "Unknown error",
        },
        { status: 400 },
      )
    }
    const fileData = new Uint8Array(bytes)
    const userId = session.user.id

    let pdfTextLayer = ""
    let pdfPageCount = 0
    let pdfHasTextLayer = true
    try {
      const { extractPdfText } = await import("@/lib/ai/pdf-text-helper")
      const pdfRes = await extractPdfText(fileData)
      pdfTextLayer = pdfRes.text
      pdfPageCount = pdfRes.pageCount
      pdfHasTextLayer = pdfRes.hasTextLayer
    } catch (pdfErr) {
      console.warn("[extract-contract] pdf-text-layer extraction failed:", pdfErr)
    }

    const fileHash = contractExtractionCacheKey(fileData)
    const cached = await prisma.contractExtractionCache.findUnique({
      where: { userId_fileHash: { userId, fileHash } },
    })
    if (cached && cached.expiresAt > new Date()) {
      console.info(
        `[extract-contract] cache HIT for ${file.name} (hash=${fileHash.slice(0, 12)})`,
      )
      return Response.json({
        success: true,
        extracted: sanitizeCachedExtraction(cached.extracted),
        confidence: cached.confidence ?? 0.9,
        s3Key: cached.s3Key,
        cached: true,
        pdfText: pdfTextLayer,
      })
    }

    const lowerName = file.name.toLowerCase()
    const isPdf = lowerName.endsWith(".pdf") || file.type === "application/pdf"
    if (!isPdf) {
      return Response.json(
        {
          error: "Contract uploads must be PDF",
          details:
            "Only PDF files are supported for contract extraction. Convert your DOCX/DOC/TXT to PDF and try again. CSV / Excel pricing files use a separate Pricing import flow.",
        },
        { status: 415 },
      )
    }

    let s3Key: string | undefined
    const timestamp = Date.now()
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_")
    const candidateKey = `contracts/${userId}/${timestamp}-${crypto.randomUUID().slice(0, 8)}-${safeName}`
    try {
      await uploadFile(candidateKey, fileData, file.type || "application/octet-stream")
      s3Key = candidateKey
    } catch (uploadErr) {
      console.warn("[extract-contract] S3 archival skipped:", uploadErr)
    }

    const mediaType = "application/pdf" as const

    const userInstructionsHint = userInstructions
      ? `\n\nAdditional user instructions:\n${userInstructions}`
      : ""

    let extracted: ExtractedContractData | undefined
    let partialWarnings: ContractWarning[] = []
    const partialLogContext = { userId, file: file.name, pageCount: pdfPageCount }
    if (pdfPageCount > MAX_PAGES_PER_CHUNK || !pdfHasTextLayer) {
      try {
        const chunked = await runChunkedExtraction({
          budgetMs: chunkBudgetUntil(deadline),
          fileData,
          fileName: file.name,
          pageCount: pdfPageCount,
          maxPagesPerChunk: MAX_PAGES_PER_CHUNK,
          userInstructionsHint,
          abortSignal: request.signal,
          logPrefix: "[extract-contract]",
        })
        extracted = chunked.merged
        partialWarnings = reportPartialExtraction(chunked, "[extract-contract]", partialLogContext)
      } catch (chunkErr) {
        if (isRequestAborted(chunkErr, request.signal)) {
          return new Response(null, { status: 499 })
        }
        console.error("[extract-contract] chunked extract error:", chunkErr, {
          userId,
          file: file.name,
          pageCount: pdfPageCount,
        })
        return Response.json(
          {
            error: "Contract extraction failed: the AI service could not read this PDF. Try again, or use Manual Entry.",
            details:
              chunkErr instanceof Error
                ? chunkErr.message.substring(0, 400)
                : "Chunked extraction failed",
            s3Key,
          },
          { status: 502 },
        )
      }
    }

    if (!extracted) try {
      const single = await extractContractSingle({
        fileData,
        fileName: file.name,
        mediaType,
        userInstructionsHint: userInstructions
          ? `\n\nAdditional user instructions:\n${userInstructions}`
          : "",
        abortSignal: request.signal,
        actionName: "extract-contract",
      })
      extracted = single.extracted
    } catch (aiError: unknown) {
      if (isRequestAborted(aiError, request.signal)) {
        return new Response(null, { status: 499 })
      }
      const errorMessage =
        aiError instanceof Error ? aiError.message : "Unknown error"
      console.error("[extract-contract] AI extraction failed:", aiError, {
        fileSize: file.size,
        mediaType,
        s3Key,
      })
      if (pdfPageCount > 0) {
        try {
          console.info(
            `[extract-contract] single-call failed for ${file.name} — falling back to chunked extraction`,
          )
          const chunked = await runChunkedExtraction({
            budgetMs: chunkBudgetUntil(deadline),
            fileData,
            fileName: file.name,
            pageCount: pdfPageCount,
            maxPagesPerChunk: FALLBACK_PAGES_PER_CHUNK,
            userInstructionsHint,
            abortSignal: request.signal,
            logPrefix: "[extract-contract]",
          })
          extracted = chunked.merged
          partialWarnings = reportPartialExtraction(chunked, "[extract-contract]", partialLogContext)
        } catch (fallbackErr) {
          console.error(
            "[extract-contract] chunked fallback also failed:",
            fallbackErr,
            { userId, file: file.name, pageCount: pdfPageCount },
          )
        }
      }
      if (!extracted) {
        return Response.json(
          {
            error: "Contract extraction failed: the AI service could not read this PDF. Try again, or use Manual Entry.",
            details: errorMessage.substring(0, 400),
            s3Key,
          },
          { status: 502 },
        )
      }
    }

    if (!extracted) {
      return Response.json(
        {
          error: "Contract extraction failed: the AI response did not match the contract format.",
          details:
            "The model returned a response that did not match the expected contract schema. Try uploading again or use Manual Entry.",
          s3Key,
        },
        { status: 502 },
      )
    }

    const sanitized = sanitizeExtractedContract(extracted)
    extracted = sanitized.extracted

    await recordContractExtractionUsage(
      session.user.id,
      session.user.name ?? session.user.email ?? "Unknown",
      `Extracted contract from ${file.name.slice(0, 40)}`,
      "[extract-contract]",
    )

    if (partialWarnings.length === 0) {
      try {
        const expiresAt = new Date()
        expiresAt.setDate(expiresAt.getDate() + 30)
        await prisma.contractExtractionCache.upsert({
          where: { userId_fileHash: { userId, fileHash } },
          create: {
            userId,
            fileHash,
            filename: file.name,
            extracted: extracted as object,
            confidence: 0.9,
            s3Key,
            expiresAt,
          },
          update: {
            extracted: extracted as object,
            confidence: 0.9,
            s3Key,
            expiresAt,
          },
        })
      } catch (cacheErr) {
        console.warn("[extract-contract] cache write failed:", cacheErr)
      }
    }

    const reviewWarnings = await checkContractExtractWithJev({
      extracted,
      text: pdfTextLayer || null,
      fileData,
      pageCount: pdfPageCount,
      signal: request.signal,
      logPrefix: "[extract-contract]",
    })

    return Response.json({
      success: true,
      extracted,
      confidence: 0.9,
      s3Key,
      cached: false,
      reviewWarnings: [...partialWarnings, ...sanitized.warnings, ...reviewWarnings],
      partial: partialWarnings.length > 0,
      pdfText: pdfTextLayer,
    })
  } catch (error) {
    if (isRequestAborted(error, request.signal)) {
      return new Response(null, { status: 499 })
    }
    console.error("Contract extraction error:", error)
    const message = error instanceof Error ? error.message : "Unknown error"

    if (message.includes("timeout") || message.includes("DEADLINE_EXCEEDED")) {
      return Response.json(
        {
          error:
            "Document too large or complex. Try a shorter document or paste key sections as text instead.",
        },
        { status: 422 }
      )
    }
    if (message.includes("SAFETY") || message.includes("blocked")) {
      return Response.json(
        {
          error:
            "The document could not be processed by the AI model. Try pasting the contract text manually.",
        },
        { status: 422 }
      )
    }

    return Response.json(
      { error: `Extraction failed: ${message.slice(0, 200)}` },
      { status: 500 }
    )
  }
}

