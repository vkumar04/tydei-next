import {
  caseSupplyCompliance,
  supplyCompliancePercent,
  type CaseSupplyCompliance,
} from "./compliance"

export interface AttributionSupply {
  isOnContract: boolean
  contractId: string | null
  extendedCost: number
  quantity: number
}

export interface AttributionCase {
  surgeonName: string | null
  totalSpend: number
  supplies: readonly AttributionSupply[]
}

export interface SurgeonRebateRow {
  name: string
  cases: number
  spend: number
  attributedRebate: number
  complianceRate: number | null
}

export type SupplyRebateRule =
  | { kind: "spend_pct"; pctRate: number }
  | { kind: "per_unit"; perUnitRate: number }
  | { kind: "none" }

export function applySupplyRebateRule(
  rule: SupplyRebateRule,
  supply: Pick<AttributionSupply, "extendedCost" | "quantity">,
): number {
  let raw: number
  switch (rule.kind) {
    case "spend_pct":
      raw = supply.extendedCost * rule.pctRate
      break
    case "per_unit":
      raw = supply.quantity * rule.perUnitRate
      break
    case "none":
    default:
      return 0
  }
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return Math.min(raw, supply.extendedCost)
}

const UNKNOWN_SURGEON = "Unknown"

export function attributeRebatesToSurgeons(
  cases: readonly AttributionCase[],
  perSupplyRebate: (supply: AttributionSupply) => number,
): SurgeonRebateRow[] {
  interface Acc {
    cases: number
    spend: number
    compliance: CaseSupplyCompliance[]
    attributedRebate: number
  }

  const bySurgeon = new Map<string, Acc>()

  for (const c of cases) {
    const name = c.surgeonName ?? UNKNOWN_SURGEON
    const entry =
      bySurgeon.get(name) ??
      ({ cases: 0, spend: 0, compliance: [], attributedRebate: 0 } satisfies Acc)

    entry.cases += 1
    entry.spend += c.totalSpend
    entry.compliance.push(
      caseSupplyCompliance(
        c.supplies.map((s) => ({
          vendorItemNo: null,
          isOnContract: s.isOnContract,
          extendedCost: s.extendedCost,
        })),
      ),
    )

    for (const s of c.supplies) {
      if (!s.isOnContract || !s.contractId) continue
      const rebate = perSupplyRebate(s)
      if (rebate <= 0) continue
      entry.attributedRebate += rebate
    }

    bySurgeon.set(name, entry)
  }

  return Array.from(bySurgeon.entries())
    .map(([name, d]) => ({
      name,
      cases: d.cases,
      spend: d.spend,
      attributedRebate: d.attributedRebate,
      complianceRate: supplyCompliancePercent(d.compliance),
    }))
    .sort((a, b) => b.attributedRebate - a.attributedRebate)
}
