"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"

export function ReferenceNumberList({
  values,
  onChange,
}: {
  values: string[]
  onChange: (next: string[]) => void
}) {
  const [draft, setDraft] = useState("")

  function commit(raw: string) {
    const tokens = raw
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
    if (tokens.length === 0) return
    const next = [...values]
    for (const t of tokens) if (!next.includes(t)) next.push(t)
    onChange(next)
    setDraft("")
  }

  return (
    <div className="space-y-2">
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault()
            commit(draft)
          }
        }}
        onBlur={() => {
          if (draft.trim()) commit(draft)
        }}
        placeholder="e.g. 6-820-00, REF-1234 (Enter or comma to add)"
      />
      {values.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {values.map((ref) => (
            <Badge key={ref} variant="secondary" className="pr-1">
              <span className="text-xs tabular-nums">{ref}</span>
              <button
                type="button"
                className="ml-1 rounded px-1 hover:bg-accent"
                aria-label={`Remove ${ref}`}
                onClick={() => onChange(values.filter((r) => r !== ref))}
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}
