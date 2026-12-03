import { generateObject, NoObjectGeneratedError } from "ai"
import { claudeHaiku } from "@/lib/ai/config"
import { isRequestAborted } from "@/lib/ai/abort"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { extractPdfText } from "@/lib/ai/pdf-text-helper"
import { ocrPdfBuffer } from "@/lib/ai/ocr-pdf"
import { splitPdfByPages, type PdfChunk } from "@/lib/ai/pdf-chunker"
import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import { partialExtractionWarning } from "@/lib/ai/partial-extraction-warning"
import {
  chunkExtractSchema,
  mergeExtractedContracts,
  type ChunkExtractData,
} from "@/lib/ai/contract-extract-merger"
import { getActiveContractExtractPrompt } from "@/lib/ai/prompts/contract-extract"
import { shouldSkipChunk } from "@/lib/ai/jev-chunk-gate"
import type { SkippedSection } from "@/lib/ai/skipped-sections-warning"

export const CHUNK_CONCURRENCY = 5

export const MAX_PAGES_PER_CHUNK = 10

export const FALLBACK_PAGES_PER_CHUNK = 4

export const CHUNK_MAX_OUTPUT_TOKENS = 32_000

export const MAX_TRUNCATION_SPLIT_DEPTH = 4

export const CHUNK_EXTRACTION_BUDGET_MS = 240_000

export type ChunkFailureKind = "truncated" | "error" | "timeout"

export interface FailedSection {
  pageStart: number
  pageEnd: number
  kind: ChunkFailureKind
  error: string
}

export class ChunkBudgetError extends Error {
  constructor(budgetMs: number) {
    super(`Not read within the ${Math.round(budgetMs / 1000)}-second extraction budget`)
    this.name = "ChunkBudgetError"
  }
}

export class ChunkTruncatedError extends Error {
  constructor(pageStart: number, pageEnd: number) {
    super(
      `Output for pages ${pageStart}-${pageEnd} hit the ${CHUNK_MAX_OUTPUT_TOKENS}-token output limit and was cut off`,
    )
    this.name = "ChunkTruncatedError"
  }
}

function isTruncatedFinish(reason: unknown): boolean {
  return reason === "length" || reason === "max-tokens" || reason === "max_tokens"
}

function isTruncationError(err: unknown): boolean {
  return (
    NoObjectGeneratedError.isInstance(err) &&
    isTruncatedFinish((err as { finishReason?: unknown }).finishReason)
  )
}

type SectionOutcome =
  | { ok: true; pageStart: number; pageEnd: number; data: ChunkExtractData | null }
  | ({ ok: false } & FailedSection)

export function createLimiter(limit: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0
  const queue: (() => void)[] = []
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active < limit) active += 1
    else await new Promise<void>((resolve) => queue.push(resolve))
    try {
      return await fn()
    } finally {
      const next = queue.shift()
      if (next) next()
      else active -= 1
    }
  }
}

export const ROUTE_MAX_DURATION_MS = 300_000

export const POST_EXTRACTION_RESERVE_MS = 45_000

export function extractionDeadline(start = Date.now()): number {
  return start + ROUTE_MAX_DURATION_MS - POST_EXTRACTION_RESERVE_MS
}

export function chunkBudgetUntil(deadline: number, now = Date.now()): number {
  return Math.max(0, Math.min(CHUNK_EXTRACTION_BUDGET_MS, deadline - now))
}

export function reportPartialExtraction(
  result: {
    chunkCount: number
    failedCount: number
    failedSections: readonly FailedSection[]
  },
  logPrefix: string,
  context: Record<string, unknown>,
): ContractWarning[] {
  const warning = partialExtractionWarning(result)
  if (!warning) return []
  console.error(
    `${logPrefix} partial extraction: ${result.failedCount} of ${result.chunkCount} sections could not be read`,
    { ...context, failedSections: result.failedSections },
  )
  return [warning]
}

export interface ChunkedExtractResult {
  merged: ExtractedContractData
  chunkCount: number
  failedCount: number
  failedSections: FailedSection[]
  truncatedSplits: number
  skippedSections: SkippedSection[]
}

interface ChunkedExtractOptions {
  fileData: Uint8Array
  fileName: string
  pageCount: number
  maxPagesPerChunk: number
  userInstructionsHint: string
  abortSignal: AbortSignal
  logPrefix: string
  budgetMs?: number
  chunkGate?: boolean
}

export async function runChunkedExtraction(
  opts: ChunkedExtractOptions,
): Promise<ChunkedExtractResult> {
  const budgetMs = opts.budgetMs ?? CHUNK_EXTRACTION_BUDGET_MS
  const budget = new AbortController()
  if (budgetMs <= 0) budget.abort(new ChunkBudgetError(budgetMs))
  const budgetTimer = setTimeout(() => budget.abort(new ChunkBudgetError(budgetMs)), Math.max(0, budgetMs))
  try {
    return await readSectionsWithinBudget(opts, budget.signal, budgetMs)
  } finally {
    clearTimeout(budgetTimer)
  }
}

async function readSectionsWithinBudget(
  opts: ChunkedExtractOptions,
  budgetSignal: AbortSignal,
  budgetMs: number,
): Promise<ChunkedExtractResult> {
  const {
    fileData,
    fileName,
    pageCount,
    maxPagesPerChunk,
    userInstructionsHint,
    abortSignal: callerSignal,
    logPrefix,
    chunkGate = false,
  } = opts
  const abortSignal = AbortSignal.any([callerSignal, budgetSignal])
  const chunks = await splitPdfByPages(fileData, { maxPagesPerChunk })
  console.info(
    `${logPrefix} chunking ${fileName} (${pageCount} pages) into ${chunks.length} sub-PDFs of ≤${maxPagesPerChunk} pages`,
  )

  const chunkPromptText = getActiveContractExtractPrompt().prompt + userInstructionsHint

  let truncatedSplits = 0
  const limited = createLimiter(CHUNK_CONCURRENCY)

  const callChunk = async (chunk: PdfChunk, rootIndex: number): Promise<ChunkExtractData | null> => {
    const chunkText = await extractPdfText(chunk.pdf)
    const isFirstChunk = chunk.pageStart === 1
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

    const skip = chunkGate && await shouldSkipChunk({
      text: chunkText.hasTextLayer ? chunkText.text : ocrText,
      firstChunk: rootIndex === 0,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      signal: abortSignal,
      logPrefix,
    })
    if (skip) return null

    const request = () =>
      generateObject({
        model: claudeHaiku,
        schema: chunkExtractSchema,
        abortSignal,
        maxOutputTokens: CHUNK_MAX_OUTPUT_TOKENS,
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
      }).then((r) => {
        if (isTruncatedFinish(r.finishReason)) {
          throw new ChunkTruncatedError(chunk.pageStart, chunk.pageEnd)
        }
        return r.object as ChunkExtractData
      })
    try {
      return await request()
    } catch (err) {
      if (isTruncationError(err)) {
        throw new ChunkTruncatedError(chunk.pageStart, chunk.pageEnd)
      }
      if (NoObjectGeneratedError.isInstance(err)) {
        console.info(
          `${logPrefix} retry chunk pages ${chunk.pageStart}-${chunk.pageEnd} after NoObjectGeneratedError`,
        )
        try {
          return await request()
        } catch (retryErr) {
          if (isTruncationError(retryErr)) {
            throw new ChunkTruncatedError(chunk.pageStart, chunk.pageEnd)
          }
          throw retryErr
        }
      }
      throw err
    }
  }

  const failed = (chunk: PdfChunk, kind: ChunkFailureKind, error: string): SectionOutcome[] => [
    { ok: false, pageStart: chunk.pageStart, pageEnd: chunk.pageEnd, kind, error },
  ]

  const readSection = async (chunk: PdfChunk, rootIndex: number, depth = 0): Promise<SectionOutcome[]> => {
    if (callerSignal.aborted) throw callerSignal.reason ?? new DOMException("Aborted", "AbortError")
    if (budgetSignal.aborted) {
      return failed(chunk, "timeout", new ChunkBudgetError(budgetMs).message)
    }
    try {
      const data = await limited(() => callChunk(chunk, rootIndex))
      return [{ ok: true, pageStart: chunk.pageStart, pageEnd: chunk.pageEnd, data }]
    } catch (err) {
      if (callerSignal.aborted) throw err
      if (budgetSignal.aborted) {
        return failed(chunk, "timeout", new ChunkBudgetError(budgetMs).message)
      }
      if (isRequestAborted(err)) throw err
      const pages = chunk.pageEnd - chunk.pageStart + 1
      if (!(err instanceof ChunkTruncatedError) || pages <= 1 || depth >= MAX_TRUNCATION_SPLIT_DEPTH) {
        return failed(
          chunk,
          err instanceof ChunkTruncatedError ? "truncated" : "error",
          err instanceof Error ? err.message : String(err),
        )
      }
      truncatedSplits += 1
      console.warn(
        `${logPrefix} output for pages ${chunk.pageStart}-${chunk.pageEnd} was cut off at ${CHUNK_MAX_OUTPUT_TOKENS} tokens; re-reading in smaller sections`,
      )
      const halves = await splitPdfByPages(chunk.pdf, {
        maxPagesPerChunk: Math.ceil(pages / 2),
      })
      const outcomes = await Promise.all(
        halves.map((half) =>
          readSection(
            {
              pdf: half.pdf,
              pageStart: chunk.pageStart + half.pageStart - 1,
              pageEnd: chunk.pageStart + half.pageEnd - 1,
            },
            rootIndex,
            depth + 1,
          ),
        ),
      )
      return outcomes.flat()
    }
  }

  const settled = await Promise.allSettled(chunks.map((chunk, index) => readSection(chunk, index)))

  const successful: ChunkExtractData[] = []
  const failedSections: FailedSection[] = []
  const skippedSections: SkippedSection[] = []
  let sectionCount = 0
  for (const res of settled) {
    if (res.status === "rejected") throw res.reason
    for (const outcome of res.value) {
      sectionCount += 1
      if (outcome.ok) {
        if (outcome.data) successful.push(outcome.data)
        else skippedSections.push({ pageStart: outcome.pageStart, pageEnd: outcome.pageEnd })
      } else {
        failedSections.push({
          pageStart: outcome.pageStart,
          pageEnd: outcome.pageEnd,
          kind: outcome.kind,
          error: outcome.error,
        })
      }
    }
  }

  if (failedSections.length > 0) {
    console.warn(
      `${logPrefix} ${failedSections.length}/${sectionCount} sections failed — merging the rest`,
      { failed: failedSections },
    )
  }
  if (successful.length === 0) {
    throw new Error(
      `All ${sectionCount} chunks failed; first failure: ${failedSections[0]?.error ?? "unknown"}`,
    )
  }

  return {
    merged: mergeExtractedContracts(successful),
    chunkCount: sectionCount,
    failedCount: failedSections.length,
    failedSections,
    truncatedSplits,
    skippedSections,
  }
}
