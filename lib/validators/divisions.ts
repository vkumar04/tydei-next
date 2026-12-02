import { z } from "zod"

export const divisionInputSchema = z.object({
  name: z.string().min(1).max(100),
  code: z.string().min(1).max(50),
  categories: z.array(z.string()).optional().default([]),
})

export type DivisionInput = z.input<typeof divisionInputSchema>
