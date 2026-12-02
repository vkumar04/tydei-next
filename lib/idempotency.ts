interface Entry<T> {
  value: T
  expiresAt: number
}

const store = new Map<string, Entry<unknown>>()

if (typeof globalThis !== "undefined") {
  const CLEANUP_INTERVAL = 5 * 60 * 1000
  const timer = setInterval(() => {
    const now = Date.now()
    for (const [k, entry] of store) {
      if (entry.expiresAt <= now) store.delete(k)
    }
  }, CLEANUP_INTERVAL)
  if (timer && typeof timer === "object" && "unref" in timer) {
    timer.unref()
  }
}

function compositeKey(scope: string, key: string): string {
  return `${scope}:${key}`
}

export function idempotencyGet<T>(scope: string, key: string): T | undefined {
  const entry = store.get(compositeKey(scope, key))
  if (!entry) return undefined
  if (entry.expiresAt <= Date.now()) {
    store.delete(compositeKey(scope, key))
    return undefined
  }
  return entry.value as T
}

export function idempotencyPut<T>(
  scope: string,
  key: string,
  value: T,
  ttlMs = 30_000,
): void {
  store.set(compositeKey(scope, key), {
    value,
    expiresAt: Date.now() + ttlMs,
  })
}

export function idempotencyResetForTests(): void {
  store.clear()
}
