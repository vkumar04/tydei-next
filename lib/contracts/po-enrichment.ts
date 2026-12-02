export interface POLineInput {
  id: string
  vendorItemNo: string | null
  unitPrice: number
  quantity: number
}

export interface ContractPriceLookupEntry {
  vendorItemNo: string
  unitPrice: number
}

export type EnrichmentSeverity = "acceptable" | "warning" | "critical"

export interface EnrichedPOLine {
  id: string
  vendorItemNo: string | null
  quantity: number
  unitPrice: number
  isOnContract: boolean
  contractPrice: number | null
  variance: number | null
  variancePercent: number | null
  severity: EnrichmentSeverity | null
}

function severityFor(absPercent: number): EnrichmentSeverity {
  if (absPercent <= 2) return "acceptable"
  if (absPercent <= 5) return "warning"
  return "critical"
}

export function enrichPOLines(input: {
  lines: POLineInput[]
  pricingItems: ContractPriceLookupEntry[]
}): EnrichedPOLine[] {
  const { lines, pricingItems } = input

  const priceMap = new Map<string, number>()
  for (const item of pricingItems) {
    if (!item.vendorItemNo) continue
    priceMap.set(item.vendorItemNo.toLowerCase(), item.unitPrice)
  }

  const out: EnrichedPOLine[] = []

  for (const line of lines) {
    if (line.vendorItemNo === null || line.vendorItemNo === undefined) {
      out.push({
        id: line.id,
        vendorItemNo: line.vendorItemNo ?? null,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        isOnContract: false,
        contractPrice: null,
        variance: null,
        variancePercent: null,
        severity: null,
      })
      continue
    }

    const key = line.vendorItemNo.toLowerCase()
    const contractPrice = priceMap.get(key)

    if (contractPrice === undefined) {
      out.push({
        id: line.id,
        vendorItemNo: line.vendorItemNo,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        isOnContract: false,
        contractPrice: null,
        variance: null,
        variancePercent: null,
        severity: null,
      })
      continue
    }

    if (contractPrice <= 0) {
      out.push({
        id: line.id,
        vendorItemNo: line.vendorItemNo,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        isOnContract: true,
        contractPrice,
        variance: null,
        variancePercent: null,
        severity: null,
      })
      continue
    }

    const variance = (line.unitPrice - contractPrice) * line.quantity
    const variancePercent =
      ((line.unitPrice - contractPrice) / contractPrice) * 100
    const severity = severityFor(Math.abs(variancePercent))

    out.push({
      id: line.id,
      vendorItemNo: line.vendorItemNo,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      isOnContract: true,
      contractPrice,
      variance,
      variancePercent,
      severity,
    })
  }

  return out
}
