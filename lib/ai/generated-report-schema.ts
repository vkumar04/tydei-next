import { z } from "zod"

export function buildGeneratedReportSchema(columns: readonly string[]) {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const col of columns) {
    shape[col] = z.union([z.string(), z.number()])
  }
  return z.object({
    title: z.string(),
    description: z.string(),
    data: z.array(z.object(shape)).max(200),
    notes: z.string().nullable().optional(),
  })
}
