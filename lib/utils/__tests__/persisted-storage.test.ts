import { describe, expect, it } from "vitest"
import { createPersistedStorage, type StorageLike } from "../persisted-storage"

function fakeStorage(options: { failWrites: () => boolean }): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (options.failWrites()) throw new Error("QuotaExceededError")
      data.set(key, value)
    },
  }
}

describe("createPersistedStorage", () => {
  it("reads back what it wrote when storage accepts the write", () => {
    const backing = fakeStorage({ failWrites: () => false })
    const storage = createPersistedStorage(() => backing)
    storage.write("k", "1")
    expect(storage.read("k")).toBe("1")
    expect(backing.data.get("k")).toBe("1")
  })

  it("keeps the newest value in memory when storage rejects the write", () => {
    let full = false
    const backing = fakeStorage({ failWrites: () => full })
    const storage = createPersistedStorage(() => backing)
    storage.write("k", "old")
    full = true
    storage.write("k", "new")
    expect(backing.data.get("k")).toBe("old")
    expect(storage.read("k")).toBe("new")
  })

  it("goes back to storage once a later write succeeds", () => {
    let full = true
    const backing = fakeStorage({ failWrites: () => full })
    const storage = createPersistedStorage(() => backing)
    storage.write("k", "memory")
    full = false
    storage.write("k", "persisted")
    backing.data.set("k", "changed-elsewhere")
    expect(storage.read("k")).toBe("changed-elsewhere")
  })

  it("falls back to memory when storage itself is unavailable", () => {
    const storage = createPersistedStorage(() => {
      throw new Error("SecurityError")
    })
    storage.write("k", "v")
    expect(storage.read("k")).toBe("v")
  })
})
