export interface AdminTablePageSummaryInput {
  rowCount: number
  page: number
  pageSize: number
  total: number
  catalogTotal: number
  search: string
  noun: readonly [singular: string, plural: string]
}

export function describeAdminTablePage(input: AdminTablePageSummaryInput): string {
  const { rowCount, page, pageSize, total, catalogTotal } = input
  const [singular, plural] = input.noun
  const search = input.search.trim()
  const noun = total === 1 ? singular : plural
  const catalogNoun = catalogTotal === 1 ? singular : plural

  if (total === 0) {
    return search
      ? `No ${plural} match “${search}” — searched all ${catalogTotal.toLocaleString()} ${catalogNoun}.`
      : `No ${plural} yet.`
  }

  if (rowCount === 0) {
    return `No ${plural} on page ${page.toLocaleString()} — ${total.toLocaleString()} ${noun} in total.`
  }

  const first = (page - 1) * pageSize + 1
  const last = first + rowCount - 1
  const range = `Showing ${first.toLocaleString()}–${last.toLocaleString()} of ${total.toLocaleString()} ${noun}`

  return search
    ? `${range} matching “${search}” (of ${catalogTotal.toLocaleString()} total)`
    : range
}

export function describeAdminTableControlScope(input: {
  rowCount: number
  pageCount: number
  catalogTotal: number
  noun: readonly [singular: string, plural: string]
}): string | null {
  const { rowCount, pageCount, catalogTotal } = input
  const [, plural] = input.noun
  if (pageCount <= 1) return null
  return (
    `Sorting and the column filters apply to the ${rowCount.toLocaleString()} ` +
    `${rowCount === 1 ? "row" : "rows"} on this page; search covers all ` +
    `${catalogTotal.toLocaleString()} ${plural}.`
  )
}
