import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"
import { createHash } from "node:crypto"
import { contractExtractionCacheKey } from "@/lib/ai/extraction-cache-key"
import type { OcrPdfOptions } from "@/lib/ai/ocr-pdf"
import type { ModelCall } from "../support/ai-route-helpers"

const ai = vi.hoisted(() => ({
  generateObject: vi.fn<(opts: ModelCall) => Promise<unknown>>(),
  generateText: vi.fn<(opts: ModelCall) => Promise<unknown>>(),
  streamObject: vi.fn<(opts: ModelCall) => unknown>(),
}))
const ocr = vi.hoisted(() => vi.fn<(pdf: Uint8Array, opts?: OcrPdfOptions) => Promise<string>>())
const db = vi.hoisted(() => ({
  contractExtractionCache: { findUnique: vi.fn(), upsert: vi.fn() },
  member: { findFirst: vi.fn() },
}))
const uploadFile = vi.hoisted(() => vi.fn<(key: string, body: Uint8Array, type: string) => Promise<void>>())
const storedFileSize = vi.hoisted(() => vi.fn<(key: string) => Promise<number | null>>())
const recordClaudeUsage = vi.hoisted(() => vi.fn())
const getSession = vi.hoisted(() => vi.fn())

const denyUnlessWriter = vi.hoisted(() => vi.fn(async (): Promise<Response | null> => null))
vi.mock("@/lib/api/import-route-auth", () => ({ denyUnlessWriter }))
vi.mock("ai", async (importActual) => ({
  ...(await importActual<typeof import("ai")>()),
  generateObject: ai.generateObject,
  generateText: ai.generateText,
  streamObject: ai.streamObject,
}))
vi.mock("@/lib/ai/ocr-pdf", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/ai/ocr-pdf")>()),
  ocrPdfBuffer: ocr,
}))
vi.mock("@/lib/db", () => ({ prisma: db }))
vi.mock("@/lib/storage", () => ({ uploadFile, storedFileSize }))
vi.mock("@/lib/ai/record-usage", () => ({ recordClaudeUsage }))
vi.mock("@/lib/auth-server", () => ({
  auth: { api: { getSession: (args: unknown) => getSession(args) } },
}))
vi.mock("@/lib/auth/active-session", async () => {
  const { auth } = await import("@/lib/auth-server")
  return {
    getActiveSession: (headers: Headers) => auth.api.getSession({ headers }),
  }
})
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))

import { POST } from "@/app/api/ai/extract-contract/stream/route"
import {
  CONTRACT_FIXTURE,
  buildTextPdf,
  contractPdfLines,
  rasterizeToScannedPdf,
} from "../support/upload-fixtures"
import {
  MB,
  fakeChunk,
  fakeContract,
  fakeObjectResult,
  fakeTextResult,
  fileOf,
  fileParts,
  multiPagePdf,
  multipartRequest,
  noObjectError,
  oversizeContentLengthRequest,
  oversizeFileRequest,
  promptText,
  readBody,
} from "../support/ai-route-helpers"

const URL = "http://localhost/api/ai/extract-contract/stream"

let textPdf: Uint8Array
let scannedPdf: Uint8Array
let twelvePagePdf: Uint8Array
let userId: string
let seq = 0
let consoleError: MockInstance<typeof console.error>

beforeAll(async () => {
  textPdf = await buildTextPdf(contractPdfLines())
  scannedPdf = await rasterizeToScannedPdf(textPdf)
  twelvePagePdf = await multiPagePdf(12)
})

beforeEach(() => {
  seq += 1
  userId = `stream-user-${seq}`
  getSession.mockReset().mockResolvedValue({
    user: { id: userId, name: "Dana Buyer", email: "dana@lighthouse.test" },
  })
  ai.generateText.mockReset()
  ai.generateObject.mockReset()
  ai.streamObject.mockReset()
  ocr.mockReset().mockResolvedValue("")
  db.contractExtractionCache.findUnique.mockReset().mockResolvedValue(null)
  db.contractExtractionCache.upsert.mockReset().mockResolvedValue({})
  db.member.findFirst.mockReset().mockResolvedValue({
    organization: { facility: { id: "fac-lighthouse" }, vendor: null },
  })
  uploadFile.mockReset().mockResolvedValue(undefined)
  storedFileSize.mockReset().mockResolvedValue(null)
  recordClaudeUsage.mockReset().mockResolvedValue({ recorded: true, creditsUsed: 25, remaining: null })
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "info").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function scriptSingle(script: { object?: unknown; text?: string; error?: unknown }) {
  if (script.error) {
    ai.generateText.mockRejectedValue(script.error)
    return
  }
  ai.generateText.mockResolvedValue(fakeTextResult(script.object, script.text ?? JSON.stringify(script.object)))
}

async function uploadPdf(bytes: Uint8Array, name = "omx-agreement.pdf", extra: Record<string, string> = {}) {
  const res = await POST(multipartRequest(URL, { file: fileOf(bytes, name, "application/pdf"), ...extra }))
  return { res, status: res.status, text: await readBody(res) }
}

function chunkRanges(): string[] {
  return ai.generateObject.mock.calls
    .map(([c]) => promptText(c).match(/This is chunk (\d+-\d+) of/)?.[1] ?? "?")
    .sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]))
}

describe("POST /api/ai/extract-contract/stream — guards", () => {
  it("rejects an unauthenticated caller with 401", async () => {
    getSession.mockResolvedValue(null)
    const { status } = await uploadPdf(textPdf)
    expect(status).toBe(401)
    expect(ai.streamObject).not.toHaveBeenCalled()
  })

  it("rate-limits a single user to 10 streamed extractions per minute", async () => {
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      statuses.push((await POST(new Request(URL, { method: "POST", body: new FormData() }))).status)
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true)
    expect(statuses[10]).toBe(429)
  })

  it("returns 413 from the declared content-length", async () => {
    expect((await POST(oversizeContentLengthRequest(URL))).status).toBe(413)
  })

  it("returns 413 with the size when the PDF itself is over 25 MB", async () => {
    const res = await POST(oversizeFileRequest(URL, "huge.pdf", "application/pdf", 30 * MB))
    expect(res.status).toBe(413)
    expect(((await res.json()) as { details: string }).details).toBe("30.0MB; max 25MB.")
  })

  it("returns 415 for a non-PDF filename before archiving or calling the model", async () => {
    const res = await POST(multipartRequest(URL, { file: fileOf("x", "agreement.docx", "application/octet-stream") }))
    expect(res.status).toBe(415)
    expect(uploadFile).not.toHaveBeenCalled()
    expect(ai.streamObject).not.toHaveBeenCalled()
  })
})

describe("POST /api/ai/extract-contract/stream — cache", () => {
  it("streams a cached extract keyed by userId + versioned sha256 as one done envelope", async () => {
    db.contractExtractionCache.findUnique.mockResolvedValue({
      extracted: fakeContract({ contractName: "Cached Agreement" }),
      confidence: null,
      s3Key: `contracts/${userId}/1-aaaa0000-omx.pdf`,
      expiresAt: new Date(Date.now() + 60_000),
    })
    const { status, text } = await uploadPdf(textPdf)
    expect(status).toBe(200)
    expect(JSON.parse(text)).toMatchObject({
      extracted: { contractName: "Cached Agreement" },
      confidence: 0.9,
      s3Key: `contracts/${userId}/1-aaaa0000-omx.pdf`,
      cached: true,
      done: true,
    })
    const fileHash = contractExtractionCacheKey(textPdf)
    expect(fileHash).not.toBe(createHash("sha256").update(textPdf).update("v3").digest("hex"))
    expect(db.contractExtractionCache.findUnique).toHaveBeenCalledWith({
      where: { userId_fileHash: { userId, fileHash } },
    })
    expect(recordClaudeUsage).not.toHaveBeenCalled()
    expect(ai.streamObject).not.toHaveBeenCalled()
    expect(uploadFile).not.toHaveBeenCalled()
  })
})

describe("POST /api/ai/extract-contract/stream — single call", () => {
  it("returns one done envelope, exposes X-S3-Key, includes the text layer hint, and caches", async () => {
    const extracted = fakeContract()
    scriptSingle({ object: extracted })
    const { res, status, text } = await uploadPdf(textPdf, "OMX Agreement.pdf", { userInstructions: "Robot is capital." })

    expect(status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    const s3Key = res.headers.get("X-S3-Key")
    expect(s3Key).toMatch(new RegExp(`^contracts/${userId}/\\d+-[0-9a-f]{8}-OMX_Agreement\\.pdf$`))
    expect(uploadFile).toHaveBeenCalledWith(s3Key, expect.any(Uint8Array), "application/pdf")
    expect(JSON.parse(text)).toEqual({ extracted: JSON.parse(JSON.stringify(extracted)), s3Key, reviewWarnings: [], partial: false, done: true })

    expect(ai.generateText).toHaveBeenCalledTimes(1)
    expect(ai.generateObject).not.toHaveBeenCalled()
    const call = ai.generateText.mock.calls[0]![0]
    const prompt = promptText(call)
    expect(prompt).toContain("here is the extracted text layer of the PDF")
    expect(prompt).toContain(CONTRACT_FIXTURE.contractNumber)
    expect(prompt).toContain("Additional user instructions:\nRobot is capital.")
    expect(call.instructions).toContain("no markdown fences")
    expect(call.output).toBeUndefined()
    expect(fileParts(call)[0]).toMatchObject({ mediaType: "application/pdf", filename: "OMX Agreement.pdf" })

    expect(db.contractExtractionCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId, filename: "OMX Agreement.pdf", extracted, s3Key }),
      }),
    )
  })

  it("accepts JSON the model wrapped in markdown fences or prose", async () => {
    const extracted = fakeContract({ contractName: "Fenced Agreement" })
    scriptSingle({ object: extracted, text: `Here is the extraction:\n\n\`\`\`json\n${JSON.stringify(extracted)}\n\`\`\`` })
    const { text } = await uploadPdf(textPdf)
    expect(JSON.parse(text).extracted).toMatchObject({ contractName: "Fenced Agreement" })
  })

  it("surfaces a streamError envelope naming the provider failure instead of an empty body", async () => {
    scriptSingle({ error: new Error("invalid x-api-key") })
    const { status, text } = await uploadPdf(textPdf)
    expect(status).toBe(200)
    expect(JSON.parse(text)).toEqual({ streamError: "invalid x-api-key" })
    expect(consoleError).toHaveBeenCalledWith(
      "[extract-contract/stream]",
      expect.any(Error),
      expect.objectContaining({ userId, file: "omx-agreement.pdf" }),
    )
    expect(db.contractExtractionCache.upsert).not.toHaveBeenCalled()
  })

  it("omits X-S3-Key when archival fails but still returns the extraction", async () => {
    uploadFile.mockRejectedValue(new Error("NoSuchBucket"))
    const extracted = fakeContract()
    scriptSingle({ object: extracted })
    const { res, text } = await uploadPdf(textPdf)
    expect(res.headers.get("X-S3-Key")).toBeNull()
    expect(JSON.parse(text).extracted.vendorName).toBe(CONTRACT_FIXTURE.vendor)
  })

  it("records AI usage for a successful extraction", async () => {
    scriptSingle({ object: fakeContract() })
    await uploadPdf(textPdf)
    expect(recordClaudeUsage).toHaveBeenCalledTimes(1)
  })
})

describe("POST /api/ai/extract-contract/stream — chunked path", () => {
  it("routes a scanned PDF to chunked OCR extraction and returns one done envelope with X-S3-Key", async () => {
    ocr.mockResolvedValue(`--- page 2 ---\nAmount Financed: ${CONTRACT_FIXTURE.capitalValue}`)
    ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk({ vendorName: CONTRACT_FIXTURE.vendor, capitalCost: 785_195 })))
    const { res, text } = await uploadPdf(scannedPdf, "scan.pdf")
    expect(ai.streamObject).not.toHaveBeenCalled()
    expect(ocr).toHaveBeenCalledWith(expect.any(Uint8Array), expect.objectContaining({ logPrefix: "[extract-contract/stream]" }))
    expect(promptText(ai.generateObject.mock.calls[0]![0])).toContain(CONTRACT_FIXTURE.capitalValue)
    const s3Key = res.headers.get("X-S3-Key")
    expect(s3Key).toMatch(new RegExp(`^contracts/${userId}/`))
    expect(JSON.parse(text)).toMatchObject({
      extracted: { vendorName: CONTRACT_FIXTURE.vendor, capitalCost: 785_195 },
      confidence: 0.9,
      s3Key,
      chunked: { chunks: 1, pages: 2 },
      done: true,
    })
    expect(recordClaudeUsage).toHaveBeenCalledTimes(1)
    expect(db.contractExtractionCache.upsert).toHaveBeenCalledTimes(1)
  })

  it("chunks a 12-page text PDF into 10 + 2 pages", async () => {
    ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk({ vendorName: CONTRACT_FIXTURE.vendor })))
    const { text } = await uploadPdf(twelvePagePdf, "twelve.pdf")
    expect(chunkRanges()).toEqual(["1-10", "11-12"])
    expect(JSON.parse(text).chunked).toEqual({ chunks: 2, failedChunks: 0, skippedChunks: 0, pages: 12 })
    expect(JSON.parse(text).partial).toBe(false)
    expect(ai.streamObject).not.toHaveBeenCalled()
  })

  it("falls back to 4-page chunks when neither model returns parseable JSON", async () => {
    scriptSingle({ object: undefined, text: "Sorry, I cannot read this document." })
    ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk({ contractName: "Recovered via chunks" })))
    const { text } = await uploadPdf(textPdf)
    expect(ai.generateText).toHaveBeenCalledTimes(2)
    expect(chunkRanges()).toEqual(["1-2"])
    expect(JSON.parse(text).extracted).toMatchObject({ contractName: "Recovered via chunks" })
    expect(db.contractExtractionCache.upsert).toHaveBeenCalledTimes(1)
  })

  it("explains the schema mismatch when the single call and the chunk fallback both fail", async () => {
    scriptSingle({ object: undefined, text: "{}" })
    ai.generateObject.mockRejectedValue(noObjectError())
    const { text } = await uploadPdf(textPdf)
    expect(JSON.parse(text).streamError).toMatch(/did not match the contract schema/)
    expect(consoleError).toHaveBeenCalledWith(
      "[extract-contract/stream] chunked fallback also failed:",
      expect.any(Error),
      expect.objectContaining({ userId }),
    )
  })

  it("returns 500 naming contract extraction when every chunk of a text PDF fails", async () => {
    ai.generateObject.mockRejectedValue(new Error("429 rate_limit_error"))
    const { status, text } = await uploadPdf(twelvePagePdf, "twelve.pdf")
    expect(status).toBe(500)
    expect(JSON.parse(text).error).toBe(
      "Contract extraction failed while reading this PDF in sections. Try again, or use Manual Entry.",
    )
    expect(consoleError).toHaveBeenCalledWith(
      "[extract-contract/stream] chunked extract error:",
      expect.any(Error),
      expect.objectContaining({ userId, pageCount: 12, hasTextLayer: true }),
    )
  })

  it("warns, logs and skips the cache when one section of a chunked PDF cannot be read", async () => {
    ai.generateObject.mockImplementation(async (call) => {
      if (promptText(call).includes("This is chunk 11-12 of")) throw new Error("529 overloaded_error")
      return fakeObjectResult(fakeChunk({ vendorName: CONTRACT_FIXTURE.vendor }))
    })
    const { status, text } = await uploadPdf(twelvePagePdf, "twelve.pdf")
    const body = JSON.parse(text)
    expect(status).toBe(200)
    expect(body.partial).toBe(true)
    expect(body.chunked).toEqual({ chunks: 2, failedChunks: 1, skippedChunks: 0, pages: 12 })
    expect(body.reviewWarnings[0].message).toMatch(
      /^Incomplete extraction: 1 of 2 sections of this document could not be read \(pages 11-12\)/,
    )
    expect(consoleError).toHaveBeenCalledWith(
      "[extract-contract/stream] partial extraction: 1 of 2 sections could not be read",
      expect.objectContaining({
        userId,
        file: "twelve.pdf",
        pageCount: 12,
        failedSections: [expect.objectContaining({ pageStart: 11, pageEnd: 12, kind: "error" })],
      }),
    )
    expect(db.contractExtractionCache.upsert).not.toHaveBeenCalled()
  })

  describe("Jev chunk gate", () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

    function isGateCall(init?: RequestInit): boolean {
      return "scope" in (JSON.parse(String(init?.body)) as { questions: Record<string, unknown> }).questions
    }

    beforeEach(() => {
      fetchMock.mockReset().mockImplementation(async (_url, init) =>
        isGateCall(init)
          ? Response.json({ answers: { terms: { noul: 0.02 }, facts: { noul: 0.02 }, scope: { noul: 0.02 } } })
          : Response.json({ answers: {} }),
      )
      vi.stubGlobal("fetch", fetchMock)
      vi.stubEnv("TYPESAFE_API_KEY", "k")
      ai.generateObject.mockResolvedValue(fakeObjectResult(fakeChunk({ vendorName: CONTRACT_FIXTURE.vendor })))
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    })

    it("is off by default", async () => {
      const { text } = await uploadPdf(twelvePagePdf, "twelve.pdf")
      expect(chunkRanges()).toEqual(["1-10", "11-12"])
      expect(fetchMock.mock.calls.some(([, init]) => isGateCall(init))).toBe(false)
      expect(JSON.parse(text).chunked.skippedChunks).toBe(0)
    })

    it("when on, names the skipped pages at info level and does not cache the result", async () => {
      vi.stubEnv("JEV_CHUNK_GATE", "on")
      const { text } = await uploadPdf(twelvePagePdf, "twelve.pdf")
      const body = JSON.parse(text)
      expect(chunkRanges()).toEqual(["1-10"])
      expect(body.partial).toBe(false)
      expect(body.chunked).toEqual({ chunks: 2, failedChunks: 0, skippedChunks: 1, pages: 12 })
      expect(body.reviewWarnings).toContainEqual(
        expect.objectContaining({
          severity: "info",
          message: expect.stringMatching(/^Not read: Pages 11–12 were treated as boilerplate and not read\./),
        }),
      )
      expect(db.contractExtractionCache.upsert).not.toHaveBeenCalled()
    })

    it("reuses the archived copy on a read-all-pages re-run instead of writing a second one", async () => {
      vi.stubEnv("JEV_CHUNK_GATE", "on")
      const first = await uploadPdf(twelvePagePdf, "twelve.pdf")
      const s3Key = first.res.headers.get("X-S3-Key")!
      expect(uploadFile).toHaveBeenCalledTimes(1)
      storedFileSize.mockResolvedValue(twelvePagePdf.byteLength)

      const second = await uploadPdf(twelvePagePdf, "twelve.pdf", { readAllPages: "1", reuseS3Key: s3Key })

      expect(storedFileSize).toHaveBeenCalledExactlyOnceWith(s3Key)
      expect(uploadFile).toHaveBeenCalledTimes(1)
      expect(second.res.headers.get("X-S3-Key")).toBe(s3Key)
      expect(JSON.parse(second.text).s3Key).toBe(s3Key)
      expect(JSON.parse(second.text).chunked.skippedChunks).toBe(0)
      expect(db.contractExtractionCache.upsert).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ create: expect.objectContaining({ s3Key }) }),
      )
    })

    it.each([
      ["another user's key", () => `contracts/someone-else/1785145274790-ab12cd34-twelve.pdf`],
      ["a key for a different file name", () => `contracts/${userId}/1785145274790-ab12cd34-other.pdf`],
      ["a key outside the contracts folder", () => `pricing/${userId}/1785145274790-ab12cd34-twelve.pdf`],
      ["a key with a path after the name", () => `contracts/${userId}/1785145274790-ab12cd34-x/../twelve.pdf`],
    ])("ignores %s and archives the upload as usual", async (_label, key) => {
      storedFileSize.mockResolvedValue(twelvePagePdf.byteLength)
      const { res } = await uploadPdf(twelvePagePdf, "twelve.pdf", { readAllPages: "1", reuseS3Key: key() })
      expect(storedFileSize).not.toHaveBeenCalled()
      expect(uploadFile).toHaveBeenCalledTimes(1)
      expect(res.headers.get("X-S3-Key")).not.toBe(key())
      expect(res.headers.get("X-S3-Key")).toMatch(new RegExp(`^contracts/${userId}/`))
    })

    it("archives again when the stored copy is missing or a different size", async () => {
      const own = `contracts/${userId}/1785145274790-ab12cd34-twelve.pdf`
      storedFileSize.mockResolvedValue(null)
      const missing = await uploadPdf(twelvePagePdf, "twelve.pdf", { readAllPages: "1", reuseS3Key: own })
      expect(missing.res.headers.get("X-S3-Key")).not.toBe(own)
      db.contractExtractionCache.findUnique.mockResolvedValue(null)
      storedFileSize.mockResolvedValue(twelvePagePdf.byteLength + 1)
      const resized = await uploadPdf(twelvePagePdf, "twelve.pdf", { readAllPages: "1", reuseS3Key: own })
      expect(resized.res.headers.get("X-S3-Key")).not.toBe(own)
      expect(uploadFile).toHaveBeenCalledTimes(2)
    })

    it("reads every page and caches when the user asks to read all pages", async () => {
      vi.stubEnv("JEV_CHUNK_GATE", "on")
      const { text } = await uploadPdf(twelvePagePdf, "twelve.pdf", { readAllPages: "1" })
      expect(chunkRanges()).toEqual(["1-10", "11-12"])
      expect(fetchMock.mock.calls.some(([, init]) => isGateCall(init))).toBe(false)
      expect(JSON.parse(text).chunked.skippedChunks).toBe(0)
      expect(db.contractExtractionCache.upsert).toHaveBeenCalledTimes(1)
    })
  })

  it("re-reads a truncated section in halves instead of returning it cut off", async () => {
    ai.generateObject.mockImplementation(async (call) => {
      if (promptText(call).includes("This is chunk 1-10 of")) {
        return { ...fakeObjectResult(fakeChunk()), finishReason: "length" as const }
      }
      return fakeObjectResult(fakeChunk({ vendorName: CONTRACT_FIXTURE.vendor }))
    })
    const { text } = await uploadPdf(twelvePagePdf, "twelve.pdf")
    const body = JSON.parse(text)
    expect(chunkRanges().toSorted()).toEqual(["1-10", "1-5", "11-12", "6-10"])
    expect(body.partial).toBe(false)
    expect(body.chunked).toEqual({ chunks: 3, failedChunks: 0, skippedChunks: 0, pages: 12 })
    expect(db.contractExtractionCache.upsert).toHaveBeenCalledTimes(1)
  })

  it("answers 499 and records nothing when Next aborts the request with ResponseAborted", async () => {
    const controller = new AbortController()
    const aborted = Object.assign(new Error("aborted"), { name: "ResponseAborted" })
    ai.generateObject.mockImplementation(async () => {
      controller.abort(aborted)
      throw aborted
    })
    const req = new Request(URL, {
      method: "POST",
      body: (() => {
        const form = new FormData()
        form.append("file", fileOf(twelvePagePdf, "twelve.pdf", "application/pdf"))
        return form
      })(),
      signal: controller.signal,
    })
    const res = await POST(req)
    expect(res.status).toBe(499)
    expect(db.contractExtractionCache.upsert).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it("tells the user a failed scan was read by OCR, with its page count", async () => {
    ai.generateObject.mockRejectedValue(new Error("overloaded"))
    const { status, text } = await uploadPdf(scannedPdf, "Rosa scan.pdf")
    expect(status).toBe(500)
    expect(JSON.parse(text).error).toMatch(/^Contract extraction failed\. "Rosa scan\.pdf" looks like a scan .*\(2 pages\)/)
  })
})
