export interface ExtractedPage {
  pageNumber: number
  text: string
}

export function splitTextIntoPages(rawText: string): ExtractedPage[] {
  if (rawText.length === 0) {
    return [{ pageNumber: 1, text: "" }]
  }

  const separator = /\f|<<<PAGE_BREAK>>>/
  if (!separator.test(rawText)) {
    return [{ pageNumber: 1, text: rawText }]
  }

  const parts = rawText.split(separator)
  return parts.map((text, idx) => ({
    pageNumber: idx + 1,
    text,
  }))
}

export function normalizePageText(pages: ExtractedPage[]): ExtractedPage[] {
  if (pages.length === 0) return []

  const pageLines: string[][] = pages.map((p) =>
    p.text.split(/\r?\n/).map((l) => l.trim()),
  )

  const topCounts = new Map<string, number>()
  const bottomCounts = new Map<string, number>()

  for (const lines of pageLines) {
    const firstNonEmpty = lines.find((l) => l.length > 0)
    if (firstNonEmpty) {
      topCounts.set(firstNonEmpty, (topCounts.get(firstNonEmpty) ?? 0) + 1)
    }
    for (let i = lines.length - 1; i >= 0; i--) {
      const candidate = lines[i]
      if (candidate && candidate.length > 0) {
        bottomCounts.set(candidate, (bottomCounts.get(candidate) ?? 0) + 1)
        break
      }
    }
  }

  const repeatedTops = new Set<string>()
  for (const [line, count] of topCounts) {
    if (count >= 3) repeatedTops.add(line)
  }
  const repeatedBottoms = new Set<string>()
  for (const [line, count] of bottomCounts) {
    if (count >= 3) repeatedBottoms.add(line)
  }

  return pages.map((page, idx) => {
    const lines = pageLines[idx]
    const filtered: string[] = []
    let topStripped = false
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!topStripped && line.length === 0) {
        continue
      }
      if (!topStripped) {
        topStripped = true
        if (repeatedTops.has(line)) {
          continue
        }
      }
      filtered.push(line)
    }

    for (let i = filtered.length - 1; i >= 0; i--) {
      const line = filtered[i]
      if (line.length === 0) continue
      if (repeatedBottoms.has(line)) {
        filtered.splice(i, 1)
      }
      break
    }

    const joined = filtered.join(" ")
    const collapsed = joined.replace(/\s+/g, " ").trim()

    return {
      pageNumber: page.pageNumber,
      text: collapsed,
    }
  })
}
