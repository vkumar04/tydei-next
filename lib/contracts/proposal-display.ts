export const CONTRACT_EDIT_FIELD_OPTIONS: ReadonlyArray<{
  value: string
  label: string
}> = [
  { value: "name", label: "Contract name" },
  { value: "vendorName", label: "Vendor name" },
  { value: "description", label: "Description" },
  { value: "totalValue", label: "Total value ($)" },
  { value: "effectiveDate", label: "Effective date" },
  { value: "expirationDate", label: "Expiration date" },
  { value: "notes", label: "Notes" },
  { value: "contractNumber", label: "Contract #" },
  { value: "annualValue", label: "Annual value ($)" },
  { value: "gpoAffiliation", label: "GPO affiliation" },
  { value: "performancePeriod", label: "Performance period" },
  { value: "rebatePayPeriod", label: "Rebate pay period" },
  { value: "autoRenewal", label: "Auto-renewal" },
  { value: "terminationNoticeDays", label: "Termination notice (days)" },
  { value: "amortizationShape", label: "Amortization shape" },
]

const FIELD_LABELS = new Map(
  CONTRACT_EDIT_FIELD_OPTIONS.map((o) => [o.value, o.label]),
)

export interface ProposalChangeRow {
  key: string
  label: string
  current: string
  proposed: string
}

export interface ProposedTermRow {
  key: string
  label: string
  value: string
}

export function humanizeFieldName(field: string): string {
  const known = FIELD_LABELS.get(field)
  if (known) return known
  const spaced = field
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase()
  if (!spaced) return field
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

export function displayProposalValue(value: unknown): string {
  if (value === null || value === undefined) return "—"
  if (typeof value === "string") return value.trim() === "" ? "—" : value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return "—"
    return value.map(displayProposalValue).join(", ")
  }
  if (typeof value === "object") {
    const entries = Object.entries(value)
    if (entries.length === 0) return "—"
    return entries
      .map(([k, v]) => `${humanizeFieldName(k)}: ${displayProposalValue(v)}`)
      .join("; ")
  }
  return "—"
}

function stringField(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined) return row[key]
  }
  return undefined
}

export function proposalChangeRows(changes: unknown): ProposalChangeRow[] {
  if (Array.isArray(changes)) {
    const rows: ProposalChangeRow[] = []
    changes.forEach((entry, index) => {
      if (entry === null || typeof entry !== "object") return
      const row = entry as Record<string, unknown>
      const field = typeof row.field === "string" ? row.field : ""
      rows.push({
        key: `${index}-${field}`,
        label: field ? humanizeFieldName(field) : `Change ${index + 1}`,
        current: displayProposalValue(stringField(row, "currentValue", "oldValue")),
        proposed: displayProposalValue(stringField(row, "proposedValue", "newValue")),
      })
    })
    return rows
  }
  if (changes !== null && typeof changes === "object") {
    return Object.entries(changes).map(([field, value]) => ({
      key: field,
      label: humanizeFieldName(field),
      current: "—",
      proposed: displayProposalValue(value),
    }))
  }
  return []
}

export function proposedTermRows(terms: unknown): ProposedTermRow[] {
  if (terms === null || terms === undefined) return []
  if (Array.isArray(terms)) {
    return terms.map((term, index) => ({
      key: String(index),
      label: `Term ${index + 1}`,
      value: displayProposalValue(term),
    }))
  }
  if (typeof terms === "object") {
    return Object.entries(terms).map(([k, v]) => ({
      key: k,
      label: humanizeFieldName(k),
      value: displayProposalValue(v),
    }))
  }
  return [{ key: "value", label: "Proposed terms", value: displayProposalValue(terms) }]
}
