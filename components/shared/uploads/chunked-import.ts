import { clientErrorMessage } from "@/lib/action-result"
export interface ChunkedImportResult {
  inserted: number
  replaced: number
}

export async function importInChunks<T>(opts: {
  items: T[]
  chunkSize: number
  importChunk: (
    chunk: T[],
    index: number,
    total: number,
  ) => Promise<{ inserted: number; replaced?: number }>
  onProgress?: (done: number, total: number) => void
}): Promise<ChunkedImportResult> {
  const { items, chunkSize, importChunk, onProgress } = opts
  const total = items.length
  if (chunkSize <= 0) {
    throw new Error("importInChunks: chunkSize must be a positive integer")
  }

  const chunkCount = Math.ceil(total / chunkSize)

  let inserted = 0
  let replaced = 0
  let done = 0

  for (let index = 0; index < chunkCount; index++) {
    const chunk = items.slice(index * chunkSize, index * chunkSize + chunkSize)
    try {
      const res = await importChunk(chunk, index, chunkCount)
      inserted += res.inserted
      replaced += res.replaced ?? 0
    } catch (err) {
      const reason = clientErrorMessage(err, "unknown error")
      throw new Error(
        `Imported ${done} of ${total} rows before the error — ` +
          `re-importing is safe (replace semantics). Cause: ${reason}`,
      )
    }
    done += chunk.length
    onProgress?.(done, total)
  }

  return { inserted, replaced }
}
