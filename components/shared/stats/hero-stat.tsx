import type * as React from "react"

import { toneSublabelClass, toneValueClass, type Tone } from "@/lib/ui/tone-colors"

export interface HeroStatProps {
  label: string
  value: string | null
  sublabel?: string
  tone?: Tone
  icon?: React.ReactNode
  skeleton?: React.ReactNode
}

export function HeroStat({
  label,
  value,
  sublabel,
  tone = "muted",
  icon,
  skeleton,
}: HeroStatProps) {
  return (
    <div className="space-y-1">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
        {icon}
        {label}
      </p>
      {value === null && skeleton !== undefined ? (
        skeleton
      ) : (
        <p
          className={`text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl ${toneValueClass(
            tone,
          )}`}
        >
          {value ?? "—"}
        </p>
      )}
      {sublabel !== undefined && (
        <p className={`text-xs ${toneSublabelClass(tone)}`}>{sublabel}</p>
      )}
    </div>
  )
}
