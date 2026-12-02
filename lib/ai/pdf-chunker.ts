import { PDFDocument } from "pdf-lib"

export interface PdfChunk {
  pdf: Uint8Array
  pageStart: number
  pageEnd: number
}

export interface SplitOptions {
  maxPagesPerChunk: number
}

export async function splitPdfByPages(
  pdfBytes: Uint8Array | Buffer,
  opts: SplitOptions,
): Promise<PdfChunk[]> {
  if (opts.maxPagesPerChunk <= 0) {
    throw new Error("maxPagesPerChunk must be > 0")
  }

  const data = new Uint8Array(pdfBytes)

  const source = await PDFDocument.load(data, {
    updateMetadata: false,
    ignoreEncryption: true,
  })
  const totalPages = source.getPageCount()

  if (totalPages <= opts.maxPagesPerChunk) {
    return [{ pdf: data, pageStart: 1, pageEnd: totalPages }]
  }

  const chunks: PdfChunk[] = []
  for (let start = 0; start < totalPages; start += opts.maxPagesPerChunk) {
    const end = Math.min(start + opts.maxPagesPerChunk, totalPages)
    const sliceDoc = await PDFDocument.create({ updateMetadata: false })
    const indices = Array.from({ length: end - start }, (_, i) => start + i)
    const copied = await sliceDoc.copyPages(source, indices)
    for (const page of copied) sliceDoc.addPage(page)
    const sliceBytes = await sliceDoc.save({ updateFieldAppearances: false })
    chunks.push({
      pdf: sliceBytes,
      pageStart: start + 1,
      pageEnd: end,
    })
  }
  return chunks
}
