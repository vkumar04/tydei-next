const REDACT_KEYS = new Set([
  "password",
  "token",
  "apiKey",
  "api_key",
  "secret",
  "authorization",
  "cookie",
])

function redactContext(ctx: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(ctx)) {
    if (REDACT_KEYS.has(k) || REDACT_KEYS.has(k.toLowerCase())) {
      out[k] = "[redacted]"
    } else {
      out[k] = v
    }
  }
  return out
}

function shortId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().slice(0, 8)
  }
  return Math.random().toString(36).slice(2, 10)
}

export interface ReportedError {
  errorId: string
  action: string
  message: string
}

export function reportServerError(
  action: string,
  err: unknown,
  context: Record<string, unknown> = {},
): ReportedError {
  const errorId = shortId()
  const message =
    err instanceof Error ? err.message : String(err ?? "unknown error")
  const stack = err instanceof Error ? err.stack : undefined

  const payload = {
    ts: new Date().toISOString(),
    level: "error",
    action,
    errorId,
    message,
    context: redactContext(context),
    ...(stack ? { stack } : {}),
  }

  try {
    console.error(JSON.stringify(payload))
  } catch {
    console.error(
      `[${action}] errorId=${errorId} ${message}`,
      redactContext(context),
    )
  }

  return { errorId, action, message }
}
