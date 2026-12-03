import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CHUNK_GATE_TIMEOUT_MS,
  DEFAULT_CHUNK_GATE_THRESHOLD,
  askChunkGate,
  chunkGateEnabled,
  chunkGateSkips,
  chunkGateThreshold,
  shouldSkipChunk,
} from "@/lib/ai/jev-chunk-gate"
import { CHUNK_GATE_MODEL } from "@/lib/ai/jev-chunk-gate-questions"
import { isSkippedSectionsWarning, skippedSectionsWarnings } from "@/lib/ai/skipped-sections-warning"

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const longText = "General terms and conditions apply to every purchase under this Agreement. ".repeat(10)

function answer(terms: number, facts: number, scope = 0.01) {
  return Response.json({
    answers: { terms: { type: "noul", noul: terms }, facts: { type: "noul", noul: facts }, scope: { type: "noul", noul: scope } },
  })
}

function gate(overrides: Partial<Parameters<typeof shouldSkipChunk>[0]> = {}) {
  return shouldSkipChunk({ text: longText, firstChunk: false, pageStart: 11, pageEnd: 20, logPrefix: "[t]", ...overrides })
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "info").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("askChunkGate", () => {
  it("asks three yes/no questions about the chunk text in one request to a pinned model", async () => {
    fetchMock.mockResolvedValue(answer(0.02, 0.03, 0.04))
    expect(await askChunkGate("chunk text", "k")).toEqual({ terms: 0.02, facts: 0.03, scope: 0.04 })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe("https://api.typesafe.ai/v1/systemone")
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer k")
    const body = JSON.parse(String(init?.body)) as { model: string; state: { chunk: string }; questions: Record<string, { type: string }> }
    expect(body.model).toBe(CHUNK_GATE_MODEL)
    expect(body.model).not.toMatch(/latest/)
    expect(body.state.chunk).toBe("chunk text")
    expect(Object.keys(body.questions)).toEqual(["terms", "facts", "scope"])
    expect(Object.values(body.questions).every((q) => q.type === "noul")).toBe(true)
  })

  it("rejects a malformed answer", async () => {
    fetchMock.mockResolvedValue(Response.json({ answers: { terms: { noul: 0.1 }, facts: { noul: 0.1 } } }))
    await expect(askChunkGate("x", "k")).rejects.toThrow(/no answer for scope/)
  })
})

describe("chunkGateSkips", () => {
  it("skips only when every answer is below the threshold", () => {
    expect(chunkGateSkips({ terms: 0.05, facts: 0.03, scope: 0.02 })).toBe(true)
    expect(chunkGateSkips({ terms: DEFAULT_CHUNK_GATE_THRESHOLD, facts: 0.01, scope: 0.01 })).toBe(false)
    expect(chunkGateSkips({ terms: 0.01, facts: 0.5, scope: 0.01 })).toBe(false)
    expect(chunkGateSkips({ terms: 0.01, facts: 0.01, scope: 0.4 })).toBe(false)
  })
})

describe("gate settings", () => {
  it("is off unless JEV_CHUNK_GATE is exactly on and a key is set", () => {
    expect(chunkGateEnabled()).toBe(false)
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    expect(chunkGateEnabled()).toBe(false)
    vi.stubEnv("JEV_CHUNK_GATE", "true")
    expect(chunkGateEnabled()).toBe(false)
    vi.stubEnv("JEV_CHUNK_GATE", "on")
    expect(chunkGateEnabled()).toBe(true)
    vi.stubEnv("TYPESAFE_API_KEY", "")
    expect(chunkGateEnabled()).toBe(false)
  })

  it("reads the threshold from JEV_CHUNK_GATE_THRESHOLD and ignores values outside (0, 1)", () => {
    expect(chunkGateThreshold()).toBe(0.1)
    vi.stubEnv("JEV_CHUNK_GATE_THRESHOLD", "0.05")
    expect(chunkGateThreshold()).toBe(0.05)
    for (const bad of ["0", "1", "abc", "-0.2", " "]) {
      vi.stubEnv("JEV_CHUNK_GATE_THRESHOLD", bad)
      expect(chunkGateThreshold()).toBe(DEFAULT_CHUNK_GATE_THRESHOLD)
    }
  })
})

describe("shouldSkipChunk", () => {
  it("reads every chunk when TYPESAFE_API_KEY is not set", async () => {
    expect(await gate()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("never gates the first chunk or a chunk with too little text", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    fetchMock.mockResolvedValue(answer(0.01, 0.01))
    expect(await gate({ firstChunk: true, pageStart: 6, pageEnd: 10 })).toBe(false)
    expect(await gate({ text: "short" })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("skips a chunk below the threshold on all three questions and honours the env threshold", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    fetchMock.mockResolvedValue(answer(0.04, 0.03, 0.02))
    expect(await gate()).toBe(true)
    vi.stubEnv("JEV_CHUNK_GATE_THRESHOLD", "0.03")
    expect(await gate()).toBe(false)
  })

  it("reads a chunk that names covered products even with no terms or facts", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    fetchMock.mockResolvedValue(answer(0.02, 0.02, 0.88))
    expect(await gate()).toBe(false)
  })

  it("reads the chunk on an HTTP error, a network error, or a body that is not JSON", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    fetchMock.mockResolvedValueOnce(new Response("down", { status: 503 }))
    expect(await gate()).toBe(false)
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))
    expect(await gate()).toBe(false)
    fetchMock.mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 200 }))
    expect(await gate()).toBe(false)
    expect(console.warn).toHaveBeenCalledTimes(3)
  })

  it("reads the chunk when the gate times out", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    const timer = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal)
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
        }),
    )
    const pending = gate({ signal: new AbortController().signal })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    timer.abort(new DOMException("The operation timed out.", "TimeoutError"))
    expect(await pending).toBe(false)
    expect(timeoutSpy).toHaveBeenCalledWith(CHUNK_GATE_TIMEOUT_MS)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it("propagates the caller's abort whatever the error is called", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    const controller = new AbortController()
    controller.abort()
    const aborted = Object.assign(new Error("Response aborted"), { name: "ResponseAborted" })
    fetchMock.mockRejectedValue(aborted)
    await expect(gate({ signal: controller.signal })).rejects.toBe(aborted)
  })
})

describe("skippedSectionsWarnings", () => {
  it("is empty when nothing was skipped", () => {
    expect(skippedSectionsWarnings([])).toEqual([])
  })

  it("names the skipped pages at info level", () => {
    const [w] = skippedSectionsWarnings([
      { pageStart: 11, pageEnd: 20 },
      { pageStart: 31, pageEnd: 31 },
    ])
    expect(w!.severity).toBe("info")
    expect(w!.message).toBe(
      'Not read: Pages 11–20 and page 31 were treated as boilerplate and not read. If they hold terms, pricing or covered products, choose "Read all pages".',
    )
    expect(isSkippedSectionsWarning(w!)).toBe(true)
    expect(skippedSectionsWarnings([{ pageStart: 21, pageEnd: 30 }])[0]!.message).toContain("Pages 21–30 were treated")
  })
})
