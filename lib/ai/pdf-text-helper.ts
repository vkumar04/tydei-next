import { PDFParse } from "pdf-parse"

export interface PdfTextResult {
  text: string
  hasTextLayer: boolean
  pageCount: number
  truncated: boolean
  meaningfulChars: number
}

const MAX_TEXT_CHARS = 50_000

const TEXT_LAYER_MIN_CHARS = 200
const TEXT_LAYER_MIN_CHARS_PER_PAGE = 100

const SCAN_FURNITURE: RegExp[] = [
  /DocuSign\s+Envelope\s+ID:\s*[A-Za-z0-9-]+/gi,
  /Envelope\s+Id:\s*\S+/gi,
  /Transaction\s+ID:\s*\S+/gi,
  /Certificate\s+Of\s+Completion/gi,
  /Powered\s+by\s+Adobe\s+Acrobat\s+Sign|Adobe\s+Sign|EchoSign/gi,
  /--\s*\d+\s+of\s+\d+\s*--/g,
]

export function meaningfulPdfText(raw: string): string {
  let t = raw
  for (const re of SCAN_FURNITURE) t = t.replace(re, " ")
  return t.replace(/\s+/g, " ").trim()
}

export async function extractPdfText(
  pdfBytes: Uint8Array | Buffer,
): Promise<PdfTextResult> {
  let parser: PDFParse | null = null
  try {
    const data = new Uint8Array(pdfBytes)
    parser = new PDFParse({ data })
    const result = await parser.getText()
    const raw = (result.text ?? "").trim()
    const truncated = raw.length > MAX_TEXT_CHARS
    const pageCount = result.pages?.length ?? 0

    const meaningful = meaningfulPdfText(raw)
    const perPage = pageCount > 0 ? meaningful.length / pageCount : meaningful.length
    const hasTextLayer =
      meaningful.length >= TEXT_LAYER_MIN_CHARS &&
      perPage >= TEXT_LAYER_MIN_CHARS_PER_PAGE

    if (!hasTextLayer && raw.length >= TEXT_LAYER_MIN_CHARS) {
      console.warn(
        `[pdf-text-helper] ${raw.length} raw chars but only ${meaningful.length} meaningful ` +
          `(${perPage.toFixed(0)}/page over ${pageCount} pages) — treating as scanned`,
      )
    }

    return {
      text: truncated ? raw.slice(0, MAX_TEXT_CHARS) : raw,
      hasTextLayer,
      pageCount,
      truncated,
      meaningfulChars: meaningful.length,
    }
  } catch (err) {
    console.warn("[pdf-text-helper] pdf-parse failed:", err)
    return {
      text: "",
      hasTextLayer: false,
      pageCount: 0,
      truncated: false,
      meaningfulChars: 0,
    }
  } finally {
    if (parser) {
      try {
        await parser.destroy()
      } catch {
      }
    }
  }
}
