"use client"

import { useState } from "react"

let rowKeySeq = 0

export function newRowKey(prefix = "row"): string {
  rowKeySeq += 1
  return `${prefix}-${rowKeySeq}-${Math.random().toString(36).slice(2, 8)}`
}

export interface RowKeys {
  keys: string[]
  append: () => void
  removeAt: (index: number) => void
}

export function alignRowKeys(
  keys: readonly string[],
  length: number,
  extensionSeq: number,
): { aligned: string[]; extended: boolean; nextSeq: number } {
  if (keys.length < length) {
    const missing = length - keys.length
    return {
      aligned: [
        ...keys,
        ...Array.from({ length: missing }, (_, n) => `row-ext-${extensionSeq + n}`),
      ],
      extended: true,
      nextSeq: extensionSeq + missing,
    }
  }
  return { aligned: keys.slice(0, length), extended: false, nextSeq: extensionSeq }
}

export function useRowKeys(length: number): RowKeys {
  const [keys, setKeys] = useState<string[]>(() =>
    Array.from({ length }, () => newRowKey()),
  )
  const [extensionSeq, setExtensionSeq] = useState(0)
  const { aligned, extended, nextSeq } = alignRowKeys(keys, length, extensionSeq)
  if (extended) {
    setKeys(aligned)
    setExtensionSeq(nextSeq)
  }
  return {
    keys: aligned,
    append: () => setKeys([...aligned, newRowKey()]),
    removeAt: (index) => setKeys(aligned.filter((_, i) => i !== index)),
  }
}
