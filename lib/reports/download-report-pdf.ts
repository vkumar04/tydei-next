export async function downloadReportPdf(
  body: Record<string, unknown>,
  filename: string,
): Promise<void> {
  const res = await fetch("/api/reports/pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const msg: unknown = await res.json().catch(() => null)
    const error =
      msg && typeof msg === "object" && "error" in msg && typeof msg.error === "string"
        ? msg.error
        : `Export failed (${res.status})`
    throw new Error(error)
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function localIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export const ALL_TIME_REPORT_START = "2000-01-01"

export function reportPdfDateRange(
  start: Date | null,
  asOf: Date,
): { from: string; to: string } {
  return {
    from: start ? localIsoDate(start) : ALL_TIME_REPORT_START,
    to: localIsoDate(asOf),
  }
}
