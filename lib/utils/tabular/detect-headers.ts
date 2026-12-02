const HEADER_TOKENS = [
  "item",
  "sku",
  "part",
  "ref",
  "reference",
  "catalog",
  "product",
  "description",
  "desc",
  "price",
  "cost",
  "uom",
  "unit",
  "category",
  "vendor",
  "manufacturer",
  "list",
  "contract",
  "discount",
  "msrp",
]

const looksLikeHeader = (row: string[]): boolean => {
  const joined = row.join(" ").toLowerCase()
  return HEADER_TOKENS.some((t) => joined.includes(t))
}

const nonEmptyCount = (row: string[]) => row.filter((c) => c).length

export type HeaderDetectionResult = {
  headers: string[]
  rows: Record<string, string>[]
  headerRowIndex: number
}

export function detectHeaderRowIndex(matrix: string[][]): number {
  const SCAN_LIMIT = Math.min(matrix.length, 15)
  let headerRowIdx = -1
  let bestScore = 0
  for (let r = 0; r < SCAN_LIMIT; r += 1) {
    const row = matrix[r] ?? []
    if (!looksLikeHeader(row)) continue
    const score = nonEmptyCount(row)
    if (score > bestScore) {
      bestScore = score
      headerRowIdx = r
    }
  }
  if (headerRowIdx === -1) {
    for (let r = 0; r < SCAN_LIMIT; r += 1) {
      if (nonEmptyCount(matrix[r] ?? []) >= 2) {
        headerRowIdx = r
        break
      }
    }
  }
  if (headerRowIdx === -1) headerRowIdx = 0
  return headerRowIdx
}

export function matrixToHeadersAndRows(
  matrix: string[][],
): HeaderDetectionResult {
  if (matrix.length === 0) {
    throw new Error("No data found in first sheet")
  }

  const headerRowIdx = detectHeaderRowIndex(matrix)

  const rawHeaderRow = matrix[headerRowIdx] ?? []
  if (rawHeaderRow.every((h) => h === "")) {
    throw new Error(
      "No headers found in the first 15 rows. Make sure your file has a row with column labels like 'Item No', 'Description', 'Price'.",
    )
  }

  const seen = new Map<string, number>()
  const headers = rawHeaderRow.map((h) => {
    const trimmed = h.trim()
    if (!trimmed) return trimmed
    const lower = trimmed.toLowerCase()
    const count = (seen.get(lower) ?? 0) + 1
    seen.set(lower, count)
    return count === 1 ? trimmed : `${trimmed} (${count})`
  })

  const rows: Record<string, string>[] = []
  for (let r = headerRowIdx + 1; r < matrix.length; r += 1) {
    const arr = matrix[r] ?? []
    if (arr.every((c) => !c)) continue
    const record: Record<string, string> = {}
    headers.forEach((h, idx) => {
      if (!h) return
      record[h] = arr[idx] ?? ""
    })
    rows.push(record)
  }

  if (rows.length === 0) {
    throw new Error("File contains no data rows")
  }

  return {
    headers: headers.filter((h) => h !== ""),
    rows,
    headerRowIndex: headerRowIdx,
  }
}
