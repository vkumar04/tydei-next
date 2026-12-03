import { z } from "zod"
import { createPaginationSchema } from "./pagination"
import { AlertTypeSchema, AlertStatusSchema, AlertSeveritySchema } from "@/lib/validators"
import {
  ALERT_SEARCH_MAX_LENGTH,
  ALERT_STATUS_FILTERS,
} from "@/lib/alerts/alert-list-filters"

export const alertFiltersSchema = z.object({
  facilityId: z.string().optional(),
  vendorId: z.string().optional(),
  portalType: z.enum(["facility", "vendor"]),
  alertType: AlertTypeSchema.optional(),
  severity: AlertSeveritySchema.optional(),
  status: AlertStatusSchema.optional(),
  statusFilter: z.enum(ALERT_STATUS_FILTERS).optional(),
  search: z.string().trim().max(ALERT_SEARCH_MAX_LENGTH).optional(),
  ...createPaginationSchema(100),
})

export type AlertFilters = z.infer<typeof alertFiltersSchema>
