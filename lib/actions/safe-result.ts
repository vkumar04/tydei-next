import { ZodError } from "zod"

export type SafeResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string }

export function isPrismaClientError(err: unknown): err is Error {
  return err instanceof Error && err.name.startsWith("PrismaClient")
}

function errorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined
  const record = err as { code?: unknown; errorCode?: unknown }
  const code = record.code ?? record.errorCode
  return code == null || code === "" ? undefined : String(code)
}

export function humanizeActionError(err: unknown, label = "action"): string {
  if (err instanceof ZodError) {
    const first = err.issues[0]
    return first
      ? `${first.path.join(".") || "input"}: ${first.message}`
      : "Validation failed"
  }
  if (isPrismaClientError(err)) {
    const code = errorCode(err)
    if (code === "P2025") return `${label} failed: record not found`
    return `${label} failed: database error (${code ?? err.name})`
  }
  if (err instanceof Error && err.message) return err.message
  const s = String(err ?? "")
  return s || "Unknown error"
}

export async function toSafeResult<T>(
  label: string,
  ctx: Record<string, unknown>,
  fn: () => Promise<T>,
): Promise<SafeResult<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (err) {
    console.error(`[${label}]`, err, ctx)
    return { ok: false, error: humanizeActionError(err, label), code: errorCode(err) }
  }
}
