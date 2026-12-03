import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelCall } from "@/tests/support/ai-route-helpers"

const ai = vi.hoisted(() => ({
  generateObject: vi.fn<(opts: ModelCall) => Promise<unknown>>(),
}))

vi.mock("ai", async (importActual) => ({
  ...(await importActual<typeof import("ai")>()),
  generateObject: ai.generateObject,
}))
vi.mock("@/lib/ai/ocr-pdf", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/ai/ocr-pdf")>()),
  ocrPdfBuffer: vi.fn(async () => ""),
}))

import { NoObjectGeneratedError } from "ai"
import {
  CHUNK_MAX_OUTPUT_TOKENS,
  MAX_PAGES_PER_CHUNK,
  reportPartialExtraction,
  runChunkedExtraction,
} from "@/lib/ai/contract-extract-chunked"
import {
  findPartialExtractionMessage,
  isPartialExtractionWarning,
  partialExtractionWarning,
} from "@/lib/ai/partial-extraction-warning"
import {
  fakeChunk,
  fakeObjectResult,
  fakeUsage,
  multiPagePdf,
  promptText,
} from "@/tests/support/ai-route-helpers"

let twentyTwoPages: Uint8Array
let onePage: Uint8Array

beforeAll(async () => {
  twentyTwoPages = await multiPagePdf(22)
  onePage = await multiPagePdf(1)
})

beforeEach(() => {
  ai.generateObject.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "info").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function rangeOf(call: ModelCall): string {
  return promptText(call).match(/This is chunk (\d+-\d+) of/)?.[1] ?? "?"
}

function ranges(): string[] {
  return ai.generateObject.mock.calls.map(([c]) => rangeOf(c))
}

function truncated() {
  return { ...fakeObjectResult(fakeChunk()), finishReason: "length" as const }
}

function truncatedNoObject(): NoObjectGeneratedError {
  return new NoObjectGeneratedError({
    message: "No object generated: could not parse the response.",
    text: '{"terms":[{"termName":"Spend Reb',
    response: { id: "resp_test", timestamp: new Date(0), modelId: "claude-haiku-5-5" },
    usage: fakeUsage(1_000, CHUNK_MAX_OUTPUT_TOKENS),
    finishReason: "length",
  })
}

function run(fileData: Uint8Array, pageCount: number, signal = new AbortController().signal) {
  return runChunkedExtraction({
    fileData,
    fileName: "agreement.pdf",
    pageCount,
    maxPagesPerChunk: MAX_PAGES_PER_CHUNK,
    userInstructionsHint: "",
    abortSignal: signal,
    logPrefix: "[test]",
  })
}

describe("runChunkedExtraction — output limit", () => {
  it("gives each chunk an output budget sized for ten dense pages", async () => {
    ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk()))
    await run(twentyTwoPages, 22)
    expect(CHUNK_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(MAX_PAGES_PER_CHUNK * 3_000)
    expect(CHUNK_MAX_OUTPUT_TOKENS).toBeLessThanOrEqual(128_000)
    for (const [call] of ai.generateObject.mock.calls) {
      expect(call.maxOutputTokens).toBe(CHUNK_MAX_OUTPUT_TOKENS)
    }
  })

  it("re-reads a chunk whose result finished on the length limit in two halves", async () => {
    ai.generateObject.mockImplementation(async (call) =>
      rangeOf(call) === "11-20" ? truncated() : fakeObjectResult(fakeChunk({ vendorName: rangeOf(call) })),
    )
    const result = await run(twentyTwoPages, 22)
    expect(ranges().toSorted()).toEqual(["1-10", "11-15", "11-20", "16-20", "21-22"])
    expect(result.chunkCount).toBe(4)
    expect(result.failedCount).toBe(0)
    expect(result.truncatedSplits).toBe(1)
  })

  it("splits on a truncated NoObjectGeneratedError without repeating the same request", async () => {
    ai.generateObject.mockImplementation(async (call) => {
      if (rangeOf(call) === "1-10") throw truncatedNoObject()
      return fakeObjectResult(fakeChunk())
    })
    const result = await run(twentyTwoPages, 22)
    expect(ranges().filter((r) => r === "1-10")).toHaveLength(1)
    expect(ranges()).toEqual(expect.arrayContaining(["1-5", "6-10"]))
    expect(result.failedCount).toBe(0)
  })

  it("keeps splitting down to single pages and counts a page that still truncates as failed", async () => {
    ai.generateObject.mockImplementation(async (call) => {
      const [start, end] = rangeOf(call).split("-").map(Number)
      if (start! <= 3 && end! >= 3) return truncated()
      return fakeObjectResult(fakeChunk())
    })
    const result = await run(twentyTwoPages, 22)
    expect(result.failedSections).toEqual([
      expect.objectContaining({ pageStart: 3, pageEnd: 3, kind: "truncated" }),
    ])
    expect(result.failedCount).toBe(1)
    expect(result.chunkCount).toBeGreaterThan(3)
    expect(partialExtractionWarning(result)?.message).toContain("(page 3)")
  })

  it("fails a one-page document that truncates instead of returning it as complete", async () => {
    ai.generateObject.mockResolvedValue(truncated())
    await expect(run(onePage, 1)).rejects.toThrow(/All 1 chunks failed.*output limit/)
  })
})

describe("runChunkedExtraction — failed sections", () => {
  it("reports which pages were not read when a chunk errors", async () => {
    ai.generateObject.mockImplementation(async (call) => {
      if (rangeOf(call) === "11-20") throw new Error("529 overloaded_error")
      return fakeObjectResult(fakeChunk())
    })
    const result = await run(twentyTwoPages, 22)
    expect(result.chunkCount).toBe(3)
    expect(result.failedCount).toBe(1)
    expect(result.failedSections).toEqual([
      { pageStart: 11, pageEnd: 20, kind: "error", error: "529 overloaded_error" },
    ])
  })

  it("still retries a non-truncated NoObjectGeneratedError once at the same size", async () => {
    let first = true
    ai.generateObject.mockImplementation(async (call) => {
      if (rangeOf(call) === "21-22" && first) {
        first = false
        throw new NoObjectGeneratedError({
          message: "No object generated: response did not match schema.",
          text: "{}",
          response: { id: "resp_test", timestamp: new Date(0), modelId: "claude-haiku-5-5" },
          usage: fakeUsage(1_000, 2),
          finishReason: "tool-calls",
        })
      }
      return fakeObjectResult(fakeChunk())
    })
    const result = await run(twentyTwoPages, 22)
    expect(ranges().filter((r) => r === "21-22")).toHaveLength(2)
    expect(result.failedCount).toBe(0)
  })

  it("propagates an abort instead of counting it as an unread section", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" })
    ai.generateObject.mockImplementation(async (call) => {
      if (rangeOf(call) === "11-20") throw abort
      return fakeObjectResult(fakeChunk())
    })
    await expect(run(twentyTwoPages, 22)).rejects.toBe(abort)
  })
})

describe("partial extraction warning", () => {
  const failedSections = [
    { pageStart: 11, pageEnd: 20, kind: "error" as const, error: "boom" },
    { pageStart: 31, pageEnd: 31, kind: "truncated" as const, error: "cut" },
  ]

  it("is absent for a complete extraction", () => {
    expect(partialExtractionWarning({ chunkCount: 3, failedCount: 0, failedSections: [] })).toBeNull()
    expect(reportPartialExtraction({ chunkCount: 3, failedCount: 0, failedSections: [] }, "[x]", {})).toEqual([])
    expect(console.error).not.toHaveBeenCalled()
  })

  it("says how many sections and which pages are missing", () => {
    const warning = partialExtractionWarning({ chunkCount: 5, failedCount: 2, failedSections })
    expect(warning?.severity).toBe("warning")
    expect(warning?.message).toMatch(
      /^Incomplete extraction: 2 of 5 sections of this document could not be read \(pages 11-20, 31\)\./,
    )
    expect(isPartialExtractionWarning(warning!)).toBe(true)
    expect(isPartialExtractionWarning({ message: "Vendor: the extractor read..." })).toBe(false)
  })

  it("logs under the action tag with the caller's context and never sends error text to the client", () => {
    const warnings = reportPartialExtraction(
      { chunkCount: 5, failedCount: 2, failedSections },
      "[extract-contract]",
      { userId: "u1", file: "a.pdf", pageCount: 41 },
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.message).not.toContain("boom")
    expect(console.error).toHaveBeenCalledWith(
      "[extract-contract] partial extraction: 2 of 5 sections could not be read",
      { userId: "u1", file: "a.pdf", pageCount: 41, failedSections },
    )
  })

  it("finds the partial message in an untyped response payload", () => {
    const warning = partialExtractionWarning({ chunkCount: 2, failedCount: 1, failedSections: [failedSections[0]!] })
    expect(findPartialExtractionMessage([{ message: "other" }, warning])).toBe(warning!.message)
    expect(findPartialExtractionMessage([{ message: "other" }])).toBeNull()
    expect(findPartialExtractionMessage(undefined)).toBeNull()
  })
})
