import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import { prisma } from "@/lib/db"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import {
  applySupplyRebateRule,
  type AttributionSupply,
  type SupplyRebateRule,
} from "@/lib/case-costing/attribute-surgeon-rebates"

export const SANITY_IMPLIED_RATE = 0.25

export interface TermTier {
  tierNumber: number
  spendMin: unknown
  spendMax: unknown
  volumeMin: number | null
  volumeMax: number | null
  rebateValue: unknown
  rebateType: string
}

export interface ContractTermLite {
  termType: string
  tiers: TermTier[]
}

export function ruleForTerm(
  term: ContractTermLite,
  onContractCogSpend: number,
  onContractUnits: number,
): SupplyRebateRule {
  if (hasSpendDollarTierLadder(term)) {
    const best = resolveTierBy(
      onContractCogSpend,
      term.tiers,
      (t) => Number(t.spendMin ?? 0),
      "EXCLUSIVE",
    )
    if (!best) return { kind: "none" }
    const pctRate = Number(best.rebateValue ?? 0)
    if (!(pctRate > 0)) return { kind: "none" }
    return { kind: "spend_pct", pctRate }
  }

  if (term.termType === "volume_rebate") {
    const perUnitTiers = term.tiers.filter(
      (t) => t.rebateType === "fixed_rebate_per_unit",
    )
    if (perUnitTiers.length === 0) return { kind: "none" }

    let best = resolveTierBy(
      onContractUnits,
      perUnitTiers,
      (t) => Number(t.volumeMin ?? 0),
      "EXCLUSIVE",
    )
    if (!best) {
      best = perUnitTiers.reduce((hi, t) =>
        Number(t.rebateValue ?? 0) > Number(hi.rebateValue ?? 0) ? t : hi,
      )
    }
    const perUnitRate = Number(best.rebateValue ?? 0)
    if (!(perUnitRate > 0)) return { kind: "none" }
    return { kind: "per_unit", perUnitRate }
  }

  return { kind: "none" }
}

export function bestRuleForContract(
  terms: ContractTermLite[],
  onContractCogSpend: number,
  onContractUnits: number,
  representative: Pick<AttributionSupply, "extendedCost" | "quantity">,
): SupplyRebateRule {
  let bestRule: SupplyRebateRule = { kind: "none" }
  let bestYield = 0
  for (const term of terms) {
    const rule = ruleForTerm(term, onContractCogSpend, onContractUnits)
    if (rule.kind === "none") continue
    const y = applySupplyRebateRule(rule, representative)
    if (y > bestYield) {
      bestYield = y
      bestRule = rule
    }
  }
  return bestRule
}

export async function buildSupplyRebateRuleMap(
  facilityId: string,
  contractIds: string[],
): Promise<Map<string, SupplyRebateRule>> {
  const ruleByContract = new Map<string, SupplyRebateRule>()
  if (contractIds.length === 0) return ruleByContract

  const contracts = await prisma.contract.findMany({
    where: { id: { in: contractIds } },
    select: {
      id: true,
      terms: {
        select: {
          termType: true,
          tiers: {
            select: {
              tierNumber: true,
              spendMin: true,
              spendMax: true,
              volumeMin: true,
              volumeMax: true,
              rebateValue: true,
              rebateType: true,
            },
          },
        },
      },
    },
  })

  const cogSpendRows = await prisma.cOGRecord.groupBy({
    by: ["contractId"],
    where: {
      facilityId,
      matchStatus: "on_contract",
      contractId: { in: contractIds },
    },
    _sum: { extendedPrice: true },
  })
  const spendByContract = new Map<string, number>()
  for (const row of cogSpendRows) {
    if (!row.contractId) continue
    spendByContract.set(row.contractId, Number(row._sum.extendedPrice ?? 0))
  }

  const unitRows = await prisma.caseSupply.groupBy({
    by: ["contractId"],
    where: {
      isOnContract: true,
      contractId: { in: contractIds },
      caseRecord: { is: { facilityId } },
    },
    _sum: { quantity: true },
  })
  const unitsByContract = new Map<string, number>()
  for (const row of unitRows) {
    if (!row.contractId) continue
    unitsByContract.set(row.contractId, Number(row._sum.quantity ?? 0))
  }

  for (const contract of contracts) {
    const onContractCogSpend = spendByContract.get(contract.id) ?? 0
    const onContractUnits = unitsByContract.get(contract.id) ?? 0

    const terms: ContractTermLite[] = contract.terms.map((t) => ({
      termType: t.termType,
      tiers: t.tiers.map((tier) => ({
        tierNumber: tier.tierNumber,
        spendMin: tier.spendMin,
        spendMax: tier.spendMax,
        volumeMin: tier.volumeMin,
        volumeMax: tier.volumeMax,
        rebateValue: tier.rebateValue,
        rebateType: tier.rebateType,
      })),
    }))

    const repExtended =
      onContractUnits > 0 && onContractCogSpend > 0
        ? onContractCogSpend / onContractUnits
        : onContractCogSpend > 0
          ? onContractCogSpend
          : 1
    const rule = bestRuleForContract(terms, onContractCogSpend, onContractUnits, {
      extendedCost: repExtended,
      quantity: 1,
    })

    if (rule.kind === "spend_pct" && rule.pctRate > SANITY_IMPLIED_RATE) {
      console.warn(
        "[buildSupplyRebateRuleMap] spend_pct rate exceeds sanity ceiling",
        {
          facilityId,
          contractId: contract.id,
          onContractCogSpend,
          pctRate: rule.pctRate,
          ceiling: SANITY_IMPLIED_RATE,
        },
      )
    } else if (
      rule.kind === "per_unit" &&
      repExtended > 0 &&
      rule.perUnitRate / repExtended > SANITY_IMPLIED_RATE
    ) {
      console.warn(
        "[buildSupplyRebateRuleMap] per_unit implied rate exceeds sanity ceiling",
        {
          facilityId,
          contractId: contract.id,
          onContractUnits,
          perUnitRate: rule.perUnitRate,
          avgLineCost: repExtended,
          impliedRate: rule.perUnitRate / repExtended,
          ceiling: SANITY_IMPLIED_RATE,
        },
      )
    }

    ruleByContract.set(contract.id, rule)
  }

  return ruleByContract
}
