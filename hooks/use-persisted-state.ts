"use client"

import { useCallback, useMemo, useState, useSyncExternalStore } from "react"

const listeners = new Set<() => void>()
const memoryFallback = new Map<string, string>()
const memoryOnlyKeys = new Set<string>()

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

function readRaw(key: string): string | null {
  if (memoryOnlyKeys.has(key)) return memoryFallback.get(key) ?? null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return memoryFallback.get(key) ?? null
  }
}

function writeRaw(key: string, raw: string) {
  memoryFallback.set(key, raw)
  try {
    window.localStorage.setItem(key, raw)
    memoryOnlyKeys.delete(key)
  } catch {
    memoryOnlyKeys.add(key)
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
    () => readRaw(key),
    () => null,
  )
  const state = useMemo(() => parseOr(raw, fallback), [raw, fallback])

  const setState = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (action) => {
      const prev = parseOr(readRaw(key), fallback)
      const next =
        typeof action === "function"
          ? (action as (p: T) => T)(prev)
          : action
      writeRaw(key, JSON.stringify(next))
      notify()
    },
    [key, fallback],
  )

  return [state, setState]
}
