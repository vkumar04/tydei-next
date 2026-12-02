import { z } from "zod"

export function createPaginationSchema(maxPageSize: number) {
  return {
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(maxPageSize).optional(),
  }
}
