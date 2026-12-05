import { clientErrorMessage } from "@/lib/action-result"
import { matrixToHeadersAndRows } from "@/lib/utils/tabular/detect-headers"
import { parseCsvRow } from "@/lib/csv/parse-row"

const MAX_FILE_SIZE = 100 * 1024 * 1024

export async function readPricingRows(
  file: File,
): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? ""
  if (ext === "csv" || ext === "txt") {
    let text = await file.text()
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
    const lines = text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .filter((l) => l.trim())
    const headers = parseCsvRow(lines[0] ?? "").map((h) =>
      h.replace(/^"|"$/g, ""),
    )
    const rows = lines.slice(1).map((line) => {
      const vals = parseCsvRow(line)
      const row: Record<string, string> = {}
      headers.forEach((h, i) => {
        row[h] = vals[i] ?? ""
      })
      return row
    })
    return { headers, rows }
  }
  if (file.size > MAX_FILE_SIZE) {
    const mb = (file.size / (1024 * 1024)).toFixed(1)
    throw new Error(
      `File is ${mb}MB; max is 100MB. Split the workbook into multiple sheets/files, or export each tab as a separate .csv.`,
    )
  }

  const XLSX = await import("xlsx")
  const arrayBuffer = await file.arrayBuffer()

  let workbook: import("xlsx").WorkBook
  try {
    workbook = XLSX.read(arrayBuffer, { type: "array" })
  } catch (err) {
    const message = clientErrorMessage(err, "")
    if (message.includes("end of central directory")) {
      throw new Error(
        "This file doesn't look like a valid .xlsx workbook. If it's a CSV, rename the extension to .csv and re-upload.",
      )
    }
    throw new Error("Failed to parse Excel file")
  }

  const firstSheetName = workbook.SheetNames[0]
  if (!firstSheetName) throw new Error("No sheets found in file")
  const sheet = workbook.Sheets[firstSheetName]
  if (!sheet) throw new Error("First sheet is empty")

  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
  })
  const matrix: string[][] = raw.map((row) =>
    (row ?? []).map((v) => String(v ?? "").trim()),
  )

  const { headers, rows } = matrixToHeadersAndRows(matrix)
  return { headers, rows }
}
