import { z } from "zod"

export const dealConstructSchema = z.object({
  benchmarkId: z.string().nullable(),
  productName: z.string().max(120),
  category: z.string().max(120).optional(),
  current: z.number(),
  floor: z.number(),
  target: z.number(),
  ask: z.number(),
  annualVolume: z.number(),
  rebatePercent: z.number(),
})

export type DealConstructInput = z.infer<typeof dealConstructSchema>
