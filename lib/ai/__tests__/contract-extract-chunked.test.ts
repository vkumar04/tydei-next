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
  CHUNK_CONCURRENCY,
  CHUNK_EXTRACTION_BUDGET_MS,
  CHUNK_MAX_OUTPUT_TOKENS,
  POST_EXTRACTION_RESERVE_MS,
  ROUTE_MAX_DURATION_MS,
  chunkBudgetUntil,
  createLimiter,
  extractionDeadline,
  MAX_PAGES_PER_CHUNK,
  MAX_TRUNCATION_SPLIT_DEPTH,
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

function run(
  fileData: Uint8Array,
  pageCount: number,
  signal = new AbortController().signal,
  budgetMs?: number,
) {
  return runChunkedExtraction({
    budgetMs,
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

  it("propagates Next's ResponseAborted, identified by the signal, instead of counting unread sections", async () => {
    const controller = new AbortController()
    const aborted = Object.assign(new Error("aborted"), { name: "ResponseAborted" })
    ai.generateObject.mockImplementation(async (call) => {
      if (rangeOf(call) === "11-20") {
        controller.abort(aborted)
        throw aborted
      }
      return fakeObjectResult(fakeChunk())
    })
    await expect(run(twentyTwoPages, 22, controller.signal)).rejects.toBe(aborted)
  })

  it("treats any error as an abort once the caller's signal is aborted", async () => {
    const controller = new AbortController()
    ai.generateObject.mockImplementation(async () => {
      controller.abort()
      throw new Error("socket hang up")
    })
    await expect(run(twentyTwoPages, 22, controller.signal)).rejects.toThrow("socket hang up")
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

describe("runChunkedExtraction — time bound", () => {
  it("budgets the chunked run from the request deadline, not from when the run starts", () => {
    expect(extractionDeadline(1_000)).toBe(1_000 + ROUTE_MAX_DURATION_MS - POST_EXTRACTION_RESERVE_MS)
    const deadline = extractionDeadline(0)
    expect(chunkBudgetUntil(deadline, 0)).toBe(CHUNK_EXTRACTION_BUDGET_MS)
    expect(chunkBudgetUntil(deadline, 200_000)).toBe(deadline - 200_000)
    expect(chunkBudgetUntil(deadline, deadline + 5)).toBe(0)
  })

  it("reads nothing and fails every section when the request has no time left", async () => {
    ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk()))
    await expect(run(twentyTwoPages, 22, undefined, 0)).rejects.toThrow(/All 3 chunks failed.*extraction budget/)
    expect(ai.generateObject).not.toHaveBeenCalled()
  })

  it("keeps split halves inside the shared concurrency limit", async () => {
    const sixty = await multiPagePdf(60)
    let inFlight = 0
    let peak = 0
    ai.generateObject.mockImplementation(async (call) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      const [start, end] = rangeOf(call).split("-").map(Number)
      return end! - start! + 1 > 5 ? truncated() : fakeObjectResult(fakeChunk())
    })
    const result = await run(sixty, 60)
    expect(result.truncatedSplits).toBe(6)
    expect(result.failedCount).toBe(0)
    expect(peak).toBeLessThanOrEqual(CHUNK_CONCURRENCY)
    expect(peak).toBe(CHUNK_CONCURRENCY)
  })

  it("hands a freed slot to the next waiter without overshooting the limit", async () => {
    const limited = createLimiter(2)
    let inFlight = 0
    let peak = 0
    const order: number[] = []
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        limited(async () => {
          inFlight += 1
          peak = Math.max(peak, inFlight)
          order.push(i)
          await new Promise((resolve) => setTimeout(resolve, 2))
          inFlight -= 1
        }),
      ),
    )
    expect(peak).toBe(2)
    expect(order).toEqual([0, 1, 2, 3, 4, 5])
  })

  it("keeps the budget inside the routes' 300-second limit and the split depth enough for one page", () => {
    expect(CHUNK_EXTRACTION_BUDGET_MS).toBeLessThanOrEqual(240_000)
    expect(2 ** MAX_TRUNCATION_SPLIT_DEPTH).toBeGreaterThanOrEqual(MAX_PAGES_PER_CHUNK)
  })

  it("reads the two halves of a truncated chunk at the same time", async () => {
    let inFlight = 0
    let peakHalves = 0
    ai.generateObject.mockImplementation(async (call) => {
      const range = rangeOf(call)
      if (range === "11-20") return truncated()
      const half = range === "11-15" || range === "16-20"
      if (half) {
        inFlight += 1
        peakHalves = Math.max(peakHalves, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 20))
        inFlight -= 1
      }
      return fakeObjectResult(fakeChunk())
    })
    const result = await run(twentyTwoPages, 22)
    expect(peakHalves).toBe(2)
    expect(result.failedCount).toBe(0)
  })

  it("counts sections still unread when the budget runs out, and keeps the ones already read", async () => {
    ai.generateObject.mockImplementation(async (call) => {
      if (rangeOf(call) !== "11-20") return fakeObjectResult(fakeChunk())
      const signal = (call as { abortSignal?: AbortSignal }).abortSignal!
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    })
    const result = await run(twentyTwoPages, 22, undefined, 60)
    expect(result.failedSections).toEqual([
      expect.objectContaining({ pageStart: 11, pageEnd: 20, kind: "timeout" }),
    ])
    expect(result.chunkCount).toBe(3)
    expect(partialExtractionWarning(result)?.message).toContain("1 of 3 sections")
  })

  it("stops splitting at the depth cap and counts the section as truncated", async () => {
    ai.generateObject.mockResolvedValue(truncated())
    const sixtyFour = await multiPagePdf(40)
    const result = await runChunkedExtraction({
      fileData: sixtyFour,
      fileName: "dense.pdf",
      pageCount: 40,
      maxPagesPerChunk: 40,
      userInstructionsHint: "",
      abortSignal: new AbortController().signal,
      logPrefix: "[test]",
    }).catch((err: unknown) => err)
    expect(String(result)).toMatch(/chunks failed/)
    const smallest = Math.min(
      ...ranges().map((r) => {
        const [start, end] = r.split("-").map(Number)
        return end! - start! + 1
      }),
    )
    expect(smallest).toBeGreaterThan(1)
    expect(ai.generateObject.mock.calls.length).toBeLessThanOrEqual(2 ** (MAX_TRUNCATION_SPLIT_DEPTH + 1) - 1)
  })
})

describe("runChunkedExtraction — Jev chunk gate", () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

  function gatedText(init?: RequestInit): string {
    return (JSON.parse(String(init?.body)) as { state: { chunk: string } }).state.chunk
  }

  function gateAnswer(low: boolean) {
    const p = low ? 0.03 : 0.95
    return Response.json({ answers: { terms: { noul: p }, facts: { noul: 0.02 }, scope: { noul: 0.02 } } })
  }

  function gated(fileData: Uint8Array, pageCount: number) {
    return runChunkedExtraction({
      fileData,
      fileName: "agreement.pdf",
      pageCount,
      maxPagesPerChunk: MAX_PAGES_PER_CHUNK,
      userInstructionsHint: "",
      abortSignal: new AbortController().signal,
      logPrefix: "[test]",
      chunkGate: true,
    })
  }

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk()))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("skips a later chunk Jev scores low on every question and never gates the first", async () => {
    fetchMock.mockImplementation(async (_url, init) => gateAnswer(gatedText(init).includes("MARKER-P11")))
    const result = await gated(twentyTwoPages, 22)
    expect(ranges().toSorted()).toEqual(["1-10", "21-22"])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.some(([, init]) => /MARKER-P2(?!\d)/.test(gatedText(init)))).toBe(false)
    expect(result.skippedSections).toEqual([{ pageStart: 11, pageEnd: 20 }])
    expect(result.failedCount).toBe(0)
    expect(result.chunkCount).toBe(3)
  })

  it("never gates either half of a first chunk that was split after truncating", async () => {
    fetchMock.mockImplementation(async () => gateAnswer(true))
    ai.generateObject.mockImplementation(async (call) =>
      rangeOf(call) === "1-10" ? { ...fakeObjectResult(fakeChunk()), finishReason: "length" as const } : fakeObjectResult(fakeChunk()),
    )
    const result = await gated(twentyTwoPages, 22)
    expect(ranges()).toEqual(expect.arrayContaining(["1-5", "6-10"]))
    expect(fetchMock.mock.calls.some(([, init]) => /MARKER-P6(?!\d)/.test(gatedText(init)))).toBe(false)
    expect(result.skippedSections).toEqual([
      { pageStart: 11, pageEnd: 20 },
      { pageStart: 21, pageEnd: 22 },
    ])
  })

  it("does not gate unless the caller turns it on", async () => {
    fetchMock.mockImplementation(async () => gateAnswer(true))
    const result = await run(twentyTwoPages, 22)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ranges()).toHaveLength(3)
    expect(result.skippedSections).toEqual([])
  })

  it("reads every chunk when the gate is down", async () => {
    fetchMock.mockResolvedValue(new Response("down", { status: 503 }))
    const result = await gated(twentyTwoPages, 22)
    expect(ranges().toSorted()).toEqual(["1-10", "11-20", "21-22"])
    expect(result.skippedSections).toEqual([])
  })

  it("makes no gate call without TYPESAFE_API_KEY", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "")
    await gated(twentyTwoPages, 22)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ranges()).toHaveLength(3)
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
