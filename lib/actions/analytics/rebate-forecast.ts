"use server"

import { cacheLife, cacheTag } from "next/cache"
import {
  contractAnalyticsTag,
  facilityAnalyticsTag,
} from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import type {
  RebateForecast as EngineRebateForecast,
  RebateForecastPoint as EngineRebateForecastPoint,
} from "@/lib/contracts/rebate-forecast-engine"
import { buildRebateForecastForContract } from "@/lib/contracts/rebate-forecast-data"

export type RebateForecastPoint = EngineRebateForecastPoint
export type RebateForecast = EngineRebateForecast

export async function getRebateForecast(
  contractId: string,
  forecastMonths = 12,
): Promise<RebateForecast> {
  return withTelemetry(
    "getRebateForecast",
    { contractId, forecastMonths },
    async () => {
      try {
        return await _getRebateForecastImpl(contractId, forecastMonths)
      } catch (err) {
        console.error("[getRebateForecast]", err, { contractId, forecastMonths })
        throw new Error("Rebate forecast is unavailable for this contract.")
      }
    },
  )
}

async function _getRebateForecastImpl(
  contractId: string,
  forecastMonths: number,
): Promise<RebateForecast> {
  const scope = await requireContractScope(contractId)
  return computeRebateForecastForScope(
    contractId,
    scope.kind === "facility" ? scope.facilityId : null,
    scope.cogScopeFacilityIds,
    forecastMonths,
    floorToHour(new Date()),
  )
}

async function computeRebateForecastForScope(
  contractId: string,
  callerFacilityId: string | null,
  cogScopeFacilityIds: string[],
  forecastMonths: number,
  now: Date,
): Promise<RebateForecast> {
  "use cache"
  cacheTag(
    contractAnalyticsTag(contractId),
    ...cogScopeFacilityIds.map(facilityAnalyticsTag),
  )
  cacheLife("hours")

  return buildRebateForecastForContract(contractId, callerFacilityId, forecastMonths, now)
}
