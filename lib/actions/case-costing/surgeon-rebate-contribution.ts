"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { buildSupplyRebateRuleMap } from "@/lib/actions/case-costing/supply-rebate-rules"
import {
  attributeRebatesToSurgeons,
  applySupplyRebateRule,
  type AttributionCase,
  type AttributionSupply,
  type SurgeonRebateRow,
} from "@/lib/case-costing/attribute-surgeon-rebates"

export interface GetSurgeonRebateContributionInput {
  facilityId?: string
  dateFrom?: string
  dateTo?: string
}

export type SurgeonRebateContributionRow = SurgeonRebateRow

function parseDateOrThrow(label: string, value: string): Date {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) {
    throw new Error(
      `getSurgeonRebateContribution: invalid ${label} (${value})`,
    )
  }
  return d
}

export async function getSurgeonRebateContribution(
  input: GetSurgeonRebateContributionInput = {},
): Promise<SurgeonRebateContributionRow[]> {
  const { facility } = await requireFacility()

  const ownedContracts = await prisma.contract.findMany({
    where: contractsOwnedByFacility(facility.id),
    select: { id: true },
  })
  const ownedContractIds = ownedContracts.map((c) => c.id)
  const ruleByContract = await buildSupplyRebateRuleMap(
    facility.id,
    ownedContractIds,
  )

  const dateFilter: { gte?: Date; lte?: Date } = {}
  if (input.dateFrom) dateFilter.gte = parseDateOrThrow("dateFrom", input.dateFrom)
  if (input.dateTo) dateFilter.lte = parseDateOrThrow("dateTo", input.dateTo)

  const cases = await prisma.case.findMany({
    where: {
      facilityId: facility.id,
      ...(dateFilter.gte || dateFilter.lte
        ? { dateOfSurgery: dateFilter }
        : {}),
    },
    select: {
      surgeonName: true,
      totalSpend: true,
      complianceStatus: true,
      supplies: {
        select: {
          isOnContract: true,
          contractId: true,
          extendedCost: true,
          quantity: true,
        },
      },
    },
  })

  const attributionCases: AttributionCase[] = cases.map((c) => ({
    surgeonName: c.surgeonName,
    totalSpend: Number(c.totalSpend),
    complianceStatus: c.complianceStatus,
    supplies: c.supplies.map((s) => ({
      isOnContract: s.isOnContract,
      contractId: s.contractId,
      extendedCost: Number(s.extendedCost),
      quantity: Number(s.quantity),
    })),
  }))

  const perSupplyRebate = (supply: AttributionSupply): number => {
    if (!supply.contractId) return 0
    const rule = ruleByContract.get(supply.contractId) ?? { kind: "none" }
    return applySupplyRebateRule(rule, supply)
  }

  const rows = attributeRebatesToSurgeons(attributionCases, perSupplyRebate)

  return serialize(rows)
}
