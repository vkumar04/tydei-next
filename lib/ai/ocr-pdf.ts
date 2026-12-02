export interface OcrPdfOptions {
  maxPages?: number
  dpi?: number
  signal?: AbortSignal
  logPrefix?: string
}

export async function ocrPdfBuffer(
  pdf: Uint8Array,
  opts: OcrPdfOptions = {},
): Promise<string> {
  const { maxPages = 10, dpi = 150, signal, logPrefix = "[ocr-pdf]" } = opts

  let worker: Awaited<
    ReturnType<typeof import("tesseract.js").createWorker>
  > | null = null
  let doc: Awaited<typeof import("mupdf")>["Document"]["prototype"] | null =
    null

  try {
    const mupdf = await import("mupdf")
    const { createWorker } = await import("tesseract.js")
    const os = await import("os")

    doc = mupdf.Document.openDocument(pdf, "application/pdf")
    const pageCount = Math.min(doc.countPages(), maxPages)
    if (pageCount <= 0) return ""

    worker = await createWorker("eng", undefined, {
      cachePath: os.tmpdir(),
      errorHandler: (err) => console.warn(`${logPrefix} worker error:`, err),
    })
    const scale = mupdf.Matrix.scale(dpi / 72, dpi / 72)
    const parts: string[] = []

    for (let i = 0; i < pageCount; i++) {
      if (signal?.aborted) break
      const page = doc.loadPage(i)
      try {
        const pixmap = page.toPixmap(
          scale,
          mupdf.ColorSpace.DeviceGray,
          false,
          true,
        )
        try {
          const png = pixmap.asPNG()
          const { data } = await worker.recognize(Buffer.from(png))
          const text = data.text?.trim()
          if (text) parts.push(`--- page ${i + 1} ---\n${text}`)
        } finally {
          pixmap.destroy()
        }
      } catch (pageErr) {
        console.warn(`${logPrefix} page ${i + 1} OCR failed:`, pageErr)
      } finally {
        page.destroy()
      }
    }

    return parts.join("\n\n")
  } catch (err) {
    console.warn(`${logPrefix} OCR pass failed, falling back to vision:`, err)
    return ""
  } finally {
    try {
      doc?.destroy()
    } catch {
    }
    if (worker) {
      try {
        await worker.terminate()
      } catch {
      }
    }
  }
}
