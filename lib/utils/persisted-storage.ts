export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface PersistedStorage {
  read(key: string): string | null
  write(key: string, raw: string): void
}

export function createPersistedStorage(getStorage: () => StorageLike): PersistedStorage {
  const memoryFallback = new Map<string, string>()
  const memoryOnlyKeys = new Set<string>()
  return {
    read(key) {
      if (memoryOnlyKeys.has(key)) return memoryFallback.get(key) ?? null
      try {
        return getStorage().getItem(key)
      } catch {
        return memoryFallback.get(key) ?? null
      }
    },
    write(key, raw) {
      memoryFallback.set(key, raw)
      try {
        getStorage().setItem(key, raw)
        memoryOnlyKeys.delete(key)
      } catch {
        memoryOnlyKeys.add(key)
      }
    },
  }
}
