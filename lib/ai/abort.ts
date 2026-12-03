const ABORT_ERROR_NAMES = new Set(["AbortError", "ResponseAborted"])

export function isAbortLikeError(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false
  const name = (err as { name?: unknown }).name
  return typeof name === "string" && ABORT_ERROR_NAMES.has(name)
}

export function isRequestAborted(err: unknown, signal?: AbortSignal | null): boolean {
  return signal?.aborted === true || isAbortLikeError(err)
}
