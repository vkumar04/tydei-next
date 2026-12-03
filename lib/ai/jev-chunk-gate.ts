import { isRequestAborted } from "@/lib/ai/abort"
import { CHUNK_GATE_MODEL, CHUNK_GATE_QUESTIONS, type ChunkGateQuestion } from "@/lib/ai/jev-chunk-gate-questions"

const ENDPOINT = "https://api.typesafe.ai/v1/systemone"

export const DEFAULT_CHUNK_GATE_THRESHOLD = 0.1

export const CHUNK_GATE_TIMEOUT_MS = 15_000

const MIN_GATE_TEXT_CHARS = 200

export type ChunkGateAnswer = Record<ChunkGateQuestion, number>

export function chunkGateEnabled(): boolean {
  return process.env.JEV_CHUNK_GATE === "on" && Boolean(process.env.TYPESAFE_API_KEY)
}

export function chunkGateThreshold(): number {
  const raw = process.env.JEV_CHUNK_GATE_THRESHOLD
  const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw)
  return Number.isFinite(value) && value > 0 && value < 1 ? value : DEFAULT_CHUNK_GATE_THRESHOLD
}

export async function askChunkGate(text: string, apiKey: string, signal?: AbortSignal): Promise<ChunkGateAnswer> {
  const timeout = AbortSignal.timeout(CHUNK_GATE_TIMEOUT_MS)
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: CHUNK_GATE_MODEL, state: { chunk: text }, questions: CHUNK_GATE_QUESTIONS }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!res.ok) throw new Error(`TypeSafe chunk gate failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  const body = (await res.json()) as { answers?: Record<string, { noul?: unknown } | undefined> }
  const answer = {} as ChunkGateAnswer
  for (const key of Object.keys(CHUNK_GATE_QUESTIONS) as ChunkGateQuestion[]) {
    const value = body.answers?.[key]?.noul
    if (typeof value !== "number") throw new Error(`TypeSafe chunk gate returned no answer for ${key}`)
    answer[key] = value
  }
  return answer
}

export function chunkGateSkips(answer: ChunkGateAnswer, threshold = DEFAULT_CHUNK_GATE_THRESHOLD): boolean {
  return (Object.keys(CHUNK_GATE_QUESTIONS) as ChunkGateQuestion[]).every((key) => answer[key] < threshold)
}

export async function shouldSkipChunk(opts: {
  text: string
  firstChunk: boolean
  pageStart: number
  pageEnd: number
  signal?: AbortSignal
  logPrefix: string
}): Promise<boolean> {
  const apiKey = process.env.TYPESAFE_API_KEY
  if (!apiKey || opts.firstChunk || opts.text.trim().length < MIN_GATE_TEXT_CHARS) return false
  try {
    const answer = await askChunkGate(opts.text, apiKey, opts.signal)
    const threshold = chunkGateThreshold()
    const skip = chunkGateSkips(answer, threshold)
    if (skip) {
      console.info(
        `${opts.logPrefix} skipping pages ${opts.pageStart}-${opts.pageEnd}: below ${threshold} on every gate question`,
        answer,
      )
    }
    return skip
  } catch (err) {
    if (isRequestAborted(err, opts.signal)) throw err
    console.warn(`${opts.logPrefix} chunk gate unavailable for pages ${opts.pageStart}-${opts.pageEnd}; reading them:`, err)
    return false
  }
}
