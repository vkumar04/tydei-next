function errorChain(err: unknown): object[] {
  const chain: object[] = []
  let current: unknown = err
  while (current && typeof current === "object" && chain.length < 6) {
    chain.push(current)
    current = (current as { cause?: unknown }).cause
  }
  return chain
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ""
  } catch {
    return ""
  }
}

export function isMemberUserUniqueViolation(err: unknown): boolean {
  return errorChain(err).some((e) => {
    const { code, meta, message } = e as { code?: unknown; meta?: unknown; message?: unknown }
    const text = `${safeStringify(meta)} ${typeof message === "string" ? message : ""}`
    if (text.includes("member_userId_key")) return true
    if (code !== "P2002") return false
    const modelName = (meta as { modelName?: unknown } | undefined)?.modelName
    return modelName === "Member" && text.includes("userId")
  })
}
