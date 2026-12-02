const PHI_HEADER_RE =
  /\b(patient|mrn|medical[\s_-]*record(?:[\s_-]*(?:no|number|#))?|d\.?o\.?b\.?|date[\s_-]*of[\s_-]*birth|birth[\s_-]*date|ssn|social[\s_-]*security|guarantor)\b|patient[\s_-]*(name|initials|id)/i

function maskPhiValue(value: string): string {
  return value.replace(/[A-Za-z]/g, "X").replace(/[0-9]/g, "0")
}

export function redactPhiSampleValues(
  headers: string[],
  rows: Record<string, string>[],
): Record<string, string>[] {
  const phiCols = headers.filter((h) => PHI_HEADER_RE.test(h))
  if (phiCols.length === 0) return rows
  return rows.map((row) => {
    const out: Record<string, string> = { ...row }
    for (const col of phiCols) {
      if (typeof out[col] === "string" && out[col]) {
        out[col] = maskPhiValue(out[col])
      }
    }
    return out
  })
}
