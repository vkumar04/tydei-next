import type { ContractWarning } from "@/lib/ai/cross-field-warnings"

export const SKIPPED_SECTIONS_PREFIX = "Not read:"

export interface SkippedSection {
  pageStart: number
  pageEnd: number
}

function pageLabel(s: SkippedSection): string {
  return s.pageStart === s.pageEnd ? `Page ${s.pageStart}` : `Pages ${s.pageStart}–${s.pageEnd}`
}

export function skippedSectionsWarnings(sections: readonly SkippedSection[]): ContractWarning[] {
  if (sections.length === 0) return []
  const labels = sections.map(pageLabel)
  const which = labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)!.toLowerCase()}`
  const verb = sections.length === 1 && sections[0]!.pageStart === sections[0]!.pageEnd ? "was" : "were"
  return [
    {
      path: ["terms"],
      severity: "info",
      message: `${SKIPPED_SECTIONS_PREFIX} ${which} ${verb} treated as boilerplate and not read. If they hold terms, pricing or covered products, choose "Read all pages".`,
    },
  ]
}

export function isSkippedSectionsWarning(warning: { message: string }): boolean {
  return warning.message.startsWith(SKIPPED_SECTIONS_PREFIX)
}
