"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import { onlySpendTargetAlerts } from "@/lib/alerts/spend-target-filter"
import {
  contractOwnershipWhere,
  contractsOwnedByFacility,
} from "@/lib/actions/contracts-auth"
import {
  buildFacilityRebateOpportunities,
  type RebateOpportunity,
} from "@/lib/rebate-optimizer/facility-opportunities"

export type { RebateOpportunity } from "@/lib/rebate-optimizer/facility-opportunities"

export interface SpendTarget {
  id: string
  contractId: string
  contractName: string
  targetSpend: number
  targetDate: string
  currentSpend: number
  percentComplete: number
}

export async function getRebateOpportunities(_facilityId?: string): Promise<RebateOpportunity[]> {
  const { facility } = await requireFacility()
  return serialize(await buildFacilityRebateOpportunities(facility.id))
}

export async function setSpendTarget(input: {
  contractId: string
  facilityId?: string
  targetSpend: number
  targetDate: string
}): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  const owned = await prisma.contract.findUnique({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  if (!owned) throw new Error("Contract not found")

  await prisma.alert.create({
    data: {
      portalType: "facility",
      alertType: "tier_threshold",
      title: `Spend target set`,
      description: `Target: $${input.targetSpend.toLocaleString()} by ${input.targetDate}`,
      severity: "low",
      status: "new_alert",
      contractId: owned.id,
      facilityId: facility.id,
      metadata: {
        type: "spend_target",
        targetSpend: input.targetSpend,
        targetDate: input.targetDate,
      },
    },
  })
}

export async function getSpendTargets(_facilityId?: string): Promise<SpendTarget[]> {
  const { facility } = await requireFacility()

  const alerts = await prisma.alert.findMany({
    where: {
      facilityId: facility.id,
      alertType: "tier_threshold",
      ...onlySpendTargetAlerts(),
      contract: contractsOwnedByFacility(facility.id),
    },
    include: {
      contract: {
        select: {
          id: true,
          name: true,
          periods: {
            select: { totalSpend: true },
            orderBy: { periodEnd: "desc" },
            take: 4,
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  })

  return serialize(alerts
    .filter((a) => {
      const meta = a.metadata as Record<string, unknown> | null
      return meta?.type === "spend_target" && a.contract
    })
    .map((a) => {
      const meta = a.metadata as Record<string, unknown>
      const currentSpend =
        a.contract?.periods.reduce((s, p) => s + Number(p.totalSpend), 0) ?? 0
      const targetSpend = Number(meta.targetSpend)

      return {
        id: a.id,
        contractId: a.contract!.id,
        contractName: a.contract!.name,
        targetSpend,
        targetDate: String(meta.targetDate),
        currentSpend,
        percentComplete:
          targetSpend > 0
            ? Math.min(100, (currentSpend / targetSpend) * 100)
            : 0,
      }
    }))
}
