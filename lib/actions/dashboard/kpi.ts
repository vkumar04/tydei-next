"use server"

import { cacheLife, cacheTag } from "next/cache"
import { facilityAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { requireFacility } from "@/lib/actions/auth"
import {
  loadDashboardKPISummary,
  type DashboardKPISummary,
} from "@/lib/dashboard/kpi-summary"

export type { DashboardKPISummary } from "@/lib/dashboard/kpi-summary"

export async function getDashboardKPISummary(): Promise<DashboardKPISummary> {
  const { facility } = await requireFacility()
  return computeDashboardKPISummary(facility.id, floorToHour(new Date()))
}

async function computeDashboardKPISummary(
  facilityId: string,
  referenceDate: Date,
): Promise<DashboardKPISummary> {
  "use cache"
  cacheTag(facilityAnalyticsTag(facilityId))
  cacheLife("minutes")
  return loadDashboardKPISummary(facilityId, referenceDate)
}
