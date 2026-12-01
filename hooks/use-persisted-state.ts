"use client"

import { useCallback, useMemo, useState, useSyncExternalStore } from "react"
import { createPersistedStorage } from "@/lib/utils/persisted-storage"

const listeners = new Set<() => void>()
const storage = createPersistedStorage(() => window.localStorage)

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

function parseOr<T>(raw: string | null, fallback: T): T {
  if (raw == null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function usePersistedState<T>(
  key: string,
  initial: T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [fallback] = useState(initial)
  const raw = useSyncExternalStore(
    subscribe,
    () => storage.read(key),
    () => null,
  )
  const state = useMemo(() => parseOr(raw, fallback), [raw, fallback])

  const setState = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (action) => {
      const prev = parseOr(storage.read(key), fallback)
      const next =
        typeof action === "function"
          ? (action as (p: T) => T)(prev)
          : action
      storage.write(key, JSON.stringify(next))
      notify()
    },
    [key, fallback],
  )

  return [state, setState]
}
