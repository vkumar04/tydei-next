"use server"

export async function withTelemetry<T>(
  actionName: string,
  ctx: Record<string, unknown>,
  fn: () => Promise<T>,
): Promise<T> {
  const started = performance.now()
  let ok = false
  try {
    const result = await fn()
    ok = true
    return result
  } finally {
    const ms = Math.round(performance.now() - started)
    const ctxParts = Object.entries(ctx)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
      .join(" ")
    try {
      console.info(
        `[analytics] ${actionName} ok=${ok} ms=${ms}${ctxParts ? " " + ctxParts : ""}`,
      )
    } catch {
    }
  }
}
