import type { ContractWarning } from "@/lib/ai/cross-field-warnings"

export const PARTIAL_EXTRACTION_PREFIX = "Incomplete extraction:"

export interface UnreadSection {
  pageStart: number
  pageEnd: number
}

function pageRangeLabel(sections: readonly UnreadSection[]): string {
  return sections
    .map((s) => (s.pageStart === s.pageEnd ? `${s.pageStart}` : `${s.pageStart}-${s.pageEnd}`))
    .join(", ")
}

export function partialExtractionWarning(result: {
  chunkCount: number
  failedCount: number
  failedSections: readonly UnreadSection[]
}): ContractWarning | null {
  if (result.failedCount <= 0) return null
  const pages = pageRangeLabel(result.failedSections)
  const plural = result.failedSections.length > 1 || pages.includes("-")
  const where = pages ? ` (page${plural ? "s" : ""} ${pages})` : ""
  return {
    path: ["terms"],
    severity: "warning",
    message: `${PARTIAL_EXTRACTION_PREFIX} ${result.failedCount} of ${result.chunkCount} sections of this document could not be read${where}. Terms, tiers or pricing on those pages are missing below. Check those pages and add what is missing by hand, or upload the document again.`,
  }
}

export function isPartialExtractionWarning(warning: { message: string }): boolean {
  return warning.message.startsWith(PARTIAL_EXTRACTION_PREFIX)
}

export function findPartialExtractionMessage(warnings: unknown): string | null {
  if (!Array.isArray(warnings)) return null
  for (const w of warnings) {
    if (
      w &&
      typeof w === "object" &&
      "message" in w &&
      typeof w.message === "string" &&
      w.message.startsWith(PARTIAL_EXTRACTION_PREFIX)
    ) {
      return w.message
    }
  }
  return null
}
