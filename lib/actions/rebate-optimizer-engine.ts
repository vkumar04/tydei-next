"use server"

import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import {
  buildFacilityEngineOpportunities,
  type RebateOptimizerEngineResult,
} from "@/lib/rebate-optimizer/engine-opportunities"

export type {
  DroppedContract,
  RebateOpportunity,
} from "@/lib/rebate-optimizer/engine"
export type { RebateAlert } from "@/lib/rebate-optimizer/alert-generator"

export async function getRebateOpportunities(): Promise<RebateOptimizerEngineResult> {
  const { facility } = await requireFacility()
  return serialize(await buildFacilityEngineOpportunities(facility.id))
}
