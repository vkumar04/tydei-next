import { recordContractExtractionUsage } from "@/lib/ai/record-extract-usage"
import { NoObjectGeneratedError } from "ai"
import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { storedFileSize, uploadFile } from "@/lib/storage"
import { isOwnContractUploadKey, safeUploadName } from "@/lib/uploads/key-policy"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { extractContractSingle } from "@/lib/ai/contract-extract-single"
import { checkContractExtractWithJev } from "@/lib/ai/jev-contract-check"
import {
  sanitizeCachedExtraction,
  sanitizeExtractedContract,
} from "@/lib/ai/sanitize-extracted-contract"
import { extractPdfText } from "@/lib/ai/pdf-text-helper"
import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import {
  runChunkedExtraction,
  chunkBudgetUntil,
  extractionDeadline,
  reportPartialExtraction,
  MAX_PAGES_PER_CHUNK,
  FALLBACK_PAGES_PER_CHUNK,
} from "@/lib/ai/contract-extract-chunked"
import { chunkGateEnabled } from "@/lib/ai/jev-chunk-gate"
import { skippedSectionsWarnings } from "@/lib/ai/skipped-sections-warning"
import { denyUnlessWriter } from "@/lib/api/import-route-auth"
import { isRequestAborted } from "@/lib/ai/abort"
import { contractExtractionCacheKey } from "@/lib/ai/extraction-cache-key"
import { MULTIPART_OVERHEAD_BYTES, readFormDataWithin } from "@/lib/api/bounded-body"

export const maxDuration = 300

const MAX_BYTES = 25 * 1024 * 1024

async function cacheExtraction(opts: {
  userId: string
  fileHash: string
  filename: string
  extracted: object
  s3Key: string | undefined
}): Promise<void> {
  try {
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + 30)
    await prisma.contractExtractionCache.upsert({
      where: { userId_fileHash: { userId: opts.userId, fileHash: opts.fileHash } },
      create: {
        userId: opts.userId,
        fileHash: opts.fileHash,
        filename: opts.filename,
        extracted: opts.extracted,
        confidence: 0.9,
        s3Key: opts.s3Key,
        expiresAt,
      },
      update: {
        extracted: opts.extracted,
        confidence: 0.9,
        s3Key: opts.s3Key,
        expiresAt,
      },
    })
  } catch (err) {
    console.warn("[extract-contract/stream] cache write skipped:", err)
  }
}

function buildExtractedResponse(payload: object, s3Key: string | undefined): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify(payload)))
      controller.close()
    },
  })
  const response = new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })
  if (s3Key) response.headers.set("X-S3-Key", s3Key)
  return response
}

export async function POST(req: Request) {
  const deadline = extractionDeadline()
  const session = await getActiveSession(await headers())
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 })

  const denied = await denyUnlessWriter(session.user.id)
  if (denied) return denied

  const { success } = rateLimit(`ai-extract-stream:${session.user.id}`, 10, 60_000)
  if (!success) {
    return Response.json({ error: "Too many requests" }, { status: 429 })
  }

  const contentLength = req.headers.get("content-length")
  if (contentLength && parseInt(contentLength) > MAX_BYTES) {
    return Response.json(
      { error: "File too large", details: "Maximum size is 25MB." },
      { status: 413 },
    )
  }

  const upload = await readFormDataWithin(req, MAX_BYTES + MULTIPART_OVERHEAD_BYTES)
  if (!upload.ok) return upload.response
  const formData = upload.value
  const file = formData.get("file") as File | null
  const userInstructions =
    (formData.get("userInstructions") as string | null)?.trim() || ""
  const chunkGate = chunkGateEnabled() && formData.get("readAllPages") !== "1"
  if (!file) return Response.json({ error: "No file provided" }, { status: 400 })
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json(
      { error: "Contract uploads must be PDF" },
      { status: 415 },
    )
  }
  if (file.size > MAX_BYTES) {
    return Response.json(
      {
        error: "File too large",
        details: `${(file.size / (1024 * 1024)).toFixed(1)}MB; max 25MB.`,
      },
      { status: 413 },
    )
  }

  const fileData = new Uint8Array(await file.arrayBuffer())
  const userId = session.user.id
  const userName = session.user.name ?? session.user.email ?? "Unknown"
  const persistExtraction = async (
    opts: Parameters<typeof cacheExtraction>[0],
    partial: boolean,
  ) => {
    if (!partial) await cacheExtraction(opts)
    await recordContractExtractionUsage(
      userId,
      userName,
      `Extracted contract from ${file.name.slice(0, 40)}`,
      "[extract-contract/stream]",
    )
  }
  const fileHash = contractExtractionCacheKey(fileData)

  const cached = await prisma.contractExtractionCache.findUnique({
    where: { userId_fileHash: { userId, fileHash } },
  })
  if (cached && cached.expiresAt > new Date()) {
    const encoder = new TextEncoder()
    const body = new ReadableStream({
      start(controller) {
        const payload = {
          extracted: sanitizeCachedExtraction(cached.extracted),
          confidence: cached.confidence ?? 0.9,
          s3Key: cached.s3Key,
          cached: true,
          done: true,
        }
        controller.enqueue(encoder.encode(JSON.stringify(payload)))
        controller.close()
      },
    })
    return new Response(body, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    })
  }

  let s3Key: string | undefined
  const reuseKey = formData.get("reuseS3Key")
  if (
    typeof reuseKey === "string" &&
    isOwnContractUploadKey(reuseKey, userId, file.name) &&
    (await storedFileSize(reuseKey)) === fileData.byteLength
  ) {
    s3Key = reuseKey
  } else {
    const candidateKey = `contracts/${userId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeUploadName(file.name)}`
    try {
      await uploadFile(candidateKey, fileData, file.type || "application/pdf")
      s3Key = candidateKey
    } catch (err) {
      console.warn("[extract-contract/stream] S3 archival skipped:", err)
    }
  }

  const pdfText = await extractPdfText(fileData)
  const textHint = pdfText.hasTextLayer
    ? `\n\nFor reference, here is the extracted text layer of the PDF (may help with tabular data):\n\n${pdfText.text}`
    : ""
  if (!pdfText.hasTextLayer) {
    console.warn(
      `[extract-contract/stream] no text layer in ${file.name} (likely scanned, ${pdfText.pageCount} pages) — vision-only`,
    )
  }
  const userInstructionsHint = userInstructions
    ? `\n\nAdditional user instructions:\n${userInstructions}`
    : ""

  if (pdfText.pageCount > MAX_PAGES_PER_CHUNK || !pdfText.hasTextLayer) {
    try {
      const chunked = await runChunkedExtraction({
        budgetMs: chunkBudgetUntil(deadline),
        fileData,
        fileName: file.name,
        pageCount: pdfText.pageCount,
        maxPagesPerChunk: MAX_PAGES_PER_CHUNK,
        userInstructionsHint,
        abortSignal: req.signal,
        logPrefix: "[extract-contract/stream]",
        chunkGate,
      })
      const { chunkCount } = chunked
      const sanitizedMerged = sanitizeExtractedContract(chunked.merged)
      const merged = sanitizedMerged.extracted
      const skippedWarnings = skippedSectionsWarnings(chunked.skippedSections)
      const partialWarnings = reportPartialExtraction(chunked, "[extract-contract/stream]", {
        userId,
        file: file.name,
        pageCount: pdfText.pageCount,
      })
      const reviewWarnings = await checkContractExtractWithJev({
        extracted: merged,
        text: pdfText.hasTextLayer ? pdfText.text : null,
        fileData,
        pageCount: pdfText.pageCount,
        signal: req.signal,
        logPrefix: "[extract-contract/stream]",
      })

      await persistExtraction({
        userId,
        fileHash,
        filename: file.name,
        extracted: merged as object,
        s3Key,
      }, partialWarnings.length > 0 || skippedWarnings.length > 0)

      return buildExtractedResponse(
        {
          extracted: merged,
          confidence: 0.9,
          s3Key,
          reviewWarnings: [...partialWarnings, ...skippedWarnings, ...sanitizedMerged.warnings, ...reviewWarnings],
          partial: partialWarnings.length > 0,
          chunked: {
            chunks: chunkCount,
            failedChunks: chunked.failedCount,
            skippedChunks: chunked.skippedSections.length,
            pages: pdfText.pageCount,
          },
          done: true,
        },
        s3Key,
      )
    } catch (error) {
      if (isRequestAborted(error, req.signal)) {
        return new Response(null, { status: 499 })
      }
      console.error(
        "[extract-contract/stream] chunked extract error:",
        error,
        {
          userId,
          file: file.name,
          pageCount: pdfText.pageCount,
          hasTextLayer: pdfText.hasTextLayer,
          meaningfulChars: pdfText.meaningfulChars,
        },
      )
      return Response.json(
        {
          error: pdfText.hasTextLayer
            ? "Contract extraction failed while reading this PDF in sections. Try again, or use Manual Entry."
            : `Contract extraction failed. "${file.name}" looks like a scan with no selectable text (${pdfText.pageCount} page${pdfText.pageCount === 1 ? "" : "s"}), so it was read by OCR. Try a text-based PDF export if you have one, or use Manual Entry.`,
        },
        { status: 500 },
      )
    }
  }

  try {
    let extracted: ExtractedContractData
    let partialWarnings: ContractWarning[] = []
    let skippedWarnings: ContractWarning[] = []
    try {
      extracted = (
        await extractContractSingle({
          fileData,
          fileName: file.name,
          textHint,
          userInstructionsHint,
          abortSignal: req.signal,
          actionName: "extract-contract/stream",
        })
      ).extracted
    } catch (err) {
      if (isRequestAborted(err, req.signal)) {
        return new Response(null, { status: 499 })
      }
      console.error("[extract-contract/stream]", err, {
        userId,
        file: file.name,
        size: file.size,
      })
      if (!NoObjectGeneratedError.isInstance(err)) {
        return buildExtractedResponse(
          { streamError: err instanceof Error ? err.message : String(err) },
          s3Key,
        )
      }
      try {
        console.info(
          `[extract-contract/stream] single call returned no object for ${file.name} — falling back to chunked extraction`,
        )
        const chunked = await runChunkedExtraction({
          budgetMs: chunkBudgetUntil(deadline),
          fileData,
          fileName: file.name,
          pageCount: pdfText.pageCount,
          maxPagesPerChunk: FALLBACK_PAGES_PER_CHUNK,
          userInstructionsHint,
          abortSignal: req.signal,
          logPrefix: "[extract-contract/stream]",
          chunkGate,
        })
        extracted = chunked.merged
        skippedWarnings = skippedSectionsWarnings(chunked.skippedSections)
        partialWarnings = reportPartialExtraction(chunked, "[extract-contract/stream]", {
          userId,
          file: file.name,
          pageCount: pdfText.pageCount,
        })
      } catch (fallbackErr) {
        console.error(
          "[extract-contract/stream] chunked fallback also failed:",
          fallbackErr,
          { userId, file: file.name, pageCount: pdfText.pageCount },
        )
        return buildExtractedResponse(
          {
            streamError:
              "the AI returned a response that did not match the contract schema, and the per-page retry could not recover it. Try re-uploading, or use Manual Entry.",
          },
          s3Key,
        )
      }
    }

    const sanitized = sanitizeExtractedContract(extracted)
    extracted = sanitized.extracted
    const reviewWarnings = await checkContractExtractWithJev({
      extracted,
      text: pdfText.text,
      fileData,
      pageCount: pdfText.pageCount,
      signal: req.signal,
      logPrefix: "[extract-contract/stream]",
    })
    await persistExtraction({
      userId,
      fileHash,
      filename: file.name,
      extracted: extracted as object,
      s3Key,
    }, partialWarnings.length > 0 || skippedWarnings.length > 0)
    return buildExtractedResponse(
      {
        extracted,
        s3Key,
        reviewWarnings: [...partialWarnings, ...skippedWarnings, ...sanitized.warnings, ...reviewWarnings],
        partial: partialWarnings.length > 0,
        done: true,
      },
      s3Key,
    )
  } catch (error) {
    if (isRequestAborted(error, req.signal)) {
      return new Response(null, { status: 499 })
    }
    console.error("[extract-contract/stream] extraction error:", error, {
      userId,
      file: file.name,
    })
    return Response.json({ error: "Extraction failed" }, { status: 500 })
  }
}
