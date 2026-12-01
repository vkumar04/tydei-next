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
  const aligned =
    keys.length >= length
      ? keys.slice(0, length)
      : [
          ...keys,
          ...Array.from(
            { length: length - keys.length },
            (_, n) => `row-pending-${keys.length + n}`,
          ),
        ]
  return {
    keys: aligned,
    append: () => setKeys([...aligned, newRowKey()]),
    removeAt: (index) => setKeys(aligned.filter((_, i) => i !== index)),
  }
}
