export interface EnrichedPOLine {
  isOnContract: boolean
  extendedPrice: number
  variance: number | null
}

export interface POSummary {
  totalLines: number
  onContractLines: number
  offContractLines: number
  offContractPercent: number
  totalSpend: number
  onContractSpend: number
  offContractSpend: number
  totalVariance: number
}

export function summarizePO(lines: EnrichedPOLine[]): POSummary {
  let onContractLines = 0
  let offContractLines = 0
  let totalSpend = 0
  let onContractSpend = 0
  let offContractSpend = 0
  let totalVariance = 0

  for (const line of lines) {
    totalSpend += line.extendedPrice
    if (line.isOnContract) {
      onContractLines++
      onContractSpend += line.extendedPrice
    } else {
      offContractLines++
      offContractSpend += line.extendedPrice
    }
    if (line.variance !== null) totalVariance += line.variance
  }

  const totalLines = lines.length
  const offContractPercent =
    totalLines > 0 ? (offContractLines / totalLines) * 100 : 0

  return {
    totalLines,
    onContractLines,
    offContractLines,
    offContractPercent,
    totalSpend,
    onContractSpend,
    offContractSpend,
    totalVariance,
  }
}

export interface POListSummary {
  totalPOs: number
  pOsWithOffContractLines: number
  totalLines: number
  totalOnContractLines: number
  totalOffContractLines: number
  totalSpend: number
  totalOnContractSpend: number
  totalOffContractSpend: number
}

export function summarizePOList(
  pos: Array<{ lines: EnrichedPOLine[] }>,
): POListSummary {
  let pOsWithOffContractLines = 0
  let totalLines = 0
  let totalOnContractLines = 0
  let totalOffContractLines = 0
  let totalSpend = 0
  let totalOnContractSpend = 0
  let totalOffContractSpend = 0

  for (const po of pos) {
    const summary = summarizePO(po.lines)
    if (summary.offContractLines > 0) pOsWithOffContractLines++
    totalLines += summary.totalLines
    totalOnContractLines += summary.onContractLines
    totalOffContractLines += summary.offContractLines
    totalSpend += summary.totalSpend
    totalOnContractSpend += summary.onContractSpend
    totalOffContractSpend += summary.offContractSpend
  }

  return {
    totalPOs: pos.length,
    pOsWithOffContractLines,
    totalLines,
    totalOnContractLines,
    totalOffContractLines,
    totalSpend,
    totalOnContractSpend,
    totalOffContractSpend,
  }
}
