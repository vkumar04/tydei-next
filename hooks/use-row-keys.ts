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

export function useRowKeys(length: number): RowKeys {
  const [keys, setKeys] = useState<string[]>(() =>
    Array.from({ length }, () => newRowKey()),
  )
  const [extensionSeq, setExtensionSeq] = useState(0)
  let aligned = keys
  if (keys.length < length) {
    const missing = length - keys.length
    aligned = [
      ...keys,
      ...Array.from({ length: missing }, (_, n) => `row-ext-${extensionSeq + n}`),
    ]
    setKeys(aligned)
    setExtensionSeq(extensionSeq + missing)
  } else if (keys.length > length) {
    aligned = keys.slice(0, length)
  }
  return {
    keys: aligned,
    append: () => setKeys([...aligned, newRowKey()]),
    removeAt: (index) => setKeys(aligned.filter((_, i) => i !== index)),
  }
}
