export type BatchItemResult<T, R> =
  | { ok: true; item: T; value: R }
  | { ok: false; item: T; error: unknown }

export async function mapInBatchesSettled<T, R>(
  items: readonly T[],
  batchSize: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<BatchItemResult<T, R>[]> {
  const size = Math.max(1, Math.floor(batchSize))
  const out: BatchItemResult<T, R>[] = []
  for (let start = 0; start < items.length; start += size) {
    const batch = items.slice(start, start + size)
    const settled = await Promise.allSettled(batch.map((item, i) => fn(item, start + i)))
    settled.forEach((s, i) => {
      const item = batch[i]!
      out.push(
        s.status === "fulfilled"
          ? { ok: true, item, value: s.value }
          : { ok: false, item, error: s.reason },
      )
    })
  }
  return out
}
