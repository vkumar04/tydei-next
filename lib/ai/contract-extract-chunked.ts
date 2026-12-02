import { generateObject, NoObjectGeneratedError } from "ai"
import { claudeHaiku } from "@/lib/ai/config"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { extractPdfText } from "@/lib/ai/pdf-text-helper"
import { ocrPdfBuffer } from "@/lib/ai/ocr-pdf"
import { splitPdfByPages } from "@/lib/ai/pdf-chunker"
import {
  chunkExtractSchema,
  mergeExtractedContracts,
  type ChunkExtractData,
} from "@/lib/ai/contract-extract-merger"
import { getActiveContractExtractPrompt } from "@/lib/ai/prompts/contract-extract"

export const CHUNK_CONCURRENCY = 5

export const MAX_PAGES_PER_CHUNK = 10

export const FALLBACK_PAGES_PER_CHUNK = 4

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = Array.from({ length: items.length })
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const i = cursor++
      if (i >= items.length) return
      try {
        const value = await fn(items[i]!, i)
        results[i] = { status: "fulfilled", value }
      } catch (reason) {
        results[i] = { status: "rejected", reason }
      }
    }
  }
  const workerCount = Math.min(limit, items.length)
  await Promise.all(Array.from({ length: workerCount }, worker))
  return results
}

export interface ChunkedExtractResult {
  merged: ExtractedContractData
  chunkCount: number
  failedCount: number
}

export async function runChunkedExtraction(opts: {
  fileData: Uint8Array
  fileName: string
  pageCount: number
  maxPagesPerChunk: number
  userInstructionsHint: string
  abortSignal: AbortSignal
  logPrefix: string
}): Promise<ChunkedExtractResult> {
  const {
    fileData,
    fileName,
    pageCount,
    maxPagesPerChunk,
    userInstructionsHint,
    abortSignal,
    logPrefix,
  } = opts
  const chunks = await splitPdfByPages(fileData, { maxPagesPerChunk })
  console.info(
    `${logPrefix} chunking ${fileName} (${pageCount} pages) into ${chunks.length} sub-PDFs of ≤${maxPagesPerChunk} pages`,
  )

  const chunkPromptText = getActiveContractExtractPrompt().prompt + userInstructionsHint

  const callChunk = async (
    chunk: (typeof chunks)[number],
    chunkIndex: number,
  ): Promise<ChunkExtractData> => {
    const chunkText = await extractPdfText(chunk.pdf)
    const isFirstChunk = chunkIndex === 0
    const useVision = !chunkText.hasTextLayer || isFirstChunk

    const sourceBlock = useVision
      ? ({
          type: "file" as const,
          data: chunk.pdf,
          mediaType: "application/pdf",
          filename: `${fileName} (pages ${chunk.pageStart}-${chunk.pageEnd})`,
        })
      : ({
          type: "text" as const,
          text: `Extracted text layer (pages ${chunk.pageStart}-${chunk.pageEnd}):\n\n${chunkText.text}`,
        })

    const ocrText = !chunkText.hasTextLayer
      ? await ocrPdfBuffer(chunk.pdf, {
          signal: abortSignal,
          logPrefix,
          maxPages: chunk.pageEnd - chunk.pageStart + 1,
        })
      : ""
    if (!chunkText.hasTextLayer) {
      console.info(
        `${logPrefix} OCR pages ${chunk.pageStart}-${chunk.pageEnd}: ${ocrText.length} chars`,
      )
    }
    const ocrBlock = ocrText
      ? ({
          type: "text" as const,
          text: `OCR text (Tesseract, pages ${chunk.pageStart}-${chunk.pageEnd}) — use these exact figures for any financing / capital / dollar amounts:\n\n${ocrText}`,
        })
      : null

    const request = () =>
      generateObject({
        model: claudeHaiku,
        schema: chunkExtractSchema,
        abortSignal,
        maxOutputTokens: 4000,
        providerOptions: {
          anthropic: { structuredOutputMode: "jsonTool" as const },
        },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: chunkPromptText,
                providerOptions: {
                  anthropic: {
                    cacheControl: { type: "ephemeral" as const },
                  },
                },
              },
              {
                type: "text",
                text: `This is chunk ${chunk.pageStart}-${chunk.pageEnd} of a ${pageCount}-page PDF (${useVision ? "sent as image" : "text layer included"}${ocrBlock ? " + OCR text" : ""}). Extract only what's visible in these pages — if header fields (contract name, vendor, type) are not on these pages, return null for them. Per-chunk results are merged downstream.`,
              },
              sourceBlock,
              ...(ocrBlock ? [ocrBlock] : []),
            ],
          },
        ],
      }).then((r) => r.object as ChunkExtractData)
    try {
      return await request()
    } catch (err) {
      if (NoObjectGeneratedError.isInstance(err)) {
        console.info(
          `${logPrefix} retry chunk pages ${chunk.pageStart}-${chunk.pageEnd} after NoObjectGeneratedError`,
        )
        return await request()
      }
      throw err
    }
  }

  const settled = await mapWithConcurrency(chunks, CHUNK_CONCURRENCY, callChunk)

  const successful: ChunkExtractData[] = []
  const failed: { chunk: string; error: string }[] = []
  settled.forEach((res, i) => {
    const c = chunks[i]!
    const label = `pages ${c.pageStart}-${c.pageEnd}`
    if (res.status === "fulfilled") {
      successful.push(res.value)
    } else {
      failed.push({
        chunk: label,
        error: res.reason instanceof Error ? res.reason.message : String(res.reason),
      })
    }
  })

  if (failed.length > 0) {
    console.warn(
      `${logPrefix} ${failed.length}/${chunks.length} chunks failed — merging the rest`,
      { failed },
    )
  }
  if (successful.length === 0) {
    throw new Error(
      `All ${chunks.length} chunks failed; first failure: ${failed[0]?.error ?? "unknown"}`,
    )
  }

  return {
    merged: mergeExtractedContracts(successful),
    chunkCount: chunks.length,
    failedCount: failed.length,
  }
}
