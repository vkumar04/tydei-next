function safeDiv(numerator: number, denominator: number): number {
  if (!denominator || !Number.isFinite(denominator)) return 0
  const result = numerator / denominator
  return Number.isFinite(result) ? result : 0
}

function safePct(numerator: number, denominator: number): number {
  return safeDiv(numerator, denominator) * 100
}

export interface UsagePeriodInput {
  period: string
  spend: number
  volume: number
  rebateEarned: number
  rebateCollected: number
}

export interface UsageReportRow extends UsagePeriodInput {
  rebateRate: number
  collectionRate: number
}

export function buildUsageReport(periods: UsagePeriodInput[]): UsageReportRow[] {
  return periods.map((p) => ({
    ...p,
    rebateRate: safePct(p.rebateEarned, p.spend),
    collectionRate: safePct(p.rebateCollected, p.rebateEarned),
  }))
}

export interface ServicePeriodInput {
  period: string
  paymentExpected: number
  balanceExpected: number
  paymentActual: number
  balanceActual: number
}

export interface ServiceReportRow extends ServicePeriodInput {
  paymentVariance: number
  balanceVariance: number
}

export function buildServiceReport(
  periods: ServicePeriodInput[],
): ServiceReportRow[] {
  return periods.map((p) => ({
    ...p,
    paymentVariance: p.paymentActual - p.paymentExpected,
    balanceVariance: p.balanceActual - p.balanceExpected,
  }))
}

export interface TieInPeriodInput {
  period: string
  spendTarget: number
  spendActual: number
  volumeTarget: number
  volumeActual: number
  rebateEarned: number
  rebateCollected: number
  paymentActual: number
  balanceExpected: number
}

export interface TieInReportRow extends TieInPeriodInput {
  spendAttainmentPct: number
  volumeAttainmentPct: number
}

export function buildTieInReport(periods: TieInPeriodInput[]): TieInReportRow[] {
  return periods.map((p) => ({
    ...p,
    spendAttainmentPct: safePct(p.spendActual, p.spendTarget),
    volumeAttainmentPct: safePct(p.volumeActual, p.volumeTarget),
  }))
}

export interface CapitalPeriodInput {
  period: string
  scheduledPayment: number
  actualPayment: number
  depreciationAmount: number
  bookValue: number
}

export interface CapitalReportRow extends CapitalPeriodInput {
  paymentVariance: number
  cumulativeDepreciation: number
}

export function buildCapitalReport(
  periods: CapitalPeriodInput[],
): CapitalReportRow[] {
  let running = 0
  return periods.map((p) => {
    running += p.depreciationAmount
    return {
      ...p,
      paymentVariance: p.actualPayment - p.scheduledPayment,
      cumulativeDepreciation: running,
    }
  })
}

export interface GroupedPeriodInput {
  period: string
  facilityId: string
  facilityName: string
  spend: number
  volume: number
  rebateEarned: number
}

export interface GroupedReportRow extends GroupedPeriodInput {
  shareOfGroupSpend: number
}

export function buildGroupedReport(
  periods: GroupedPeriodInput[],
): GroupedReportRow[] {
  const totalSpendByPeriod = new Map<string, number>()
  for (const row of periods) {
    totalSpendByPeriod.set(
      row.period,
      (totalSpendByPeriod.get(row.period) ?? 0) + row.spend,
    )
  }

  return periods.map((row) => ({
    ...row,
    shareOfGroupSpend: safePct(row.spend, totalSpendByPeriod.get(row.period) ?? 0),
  }))
}

export interface PricingOnlyItem {
  vendorItemNo: string
  itemDescription: string
  contractPrice: number
  actualPaidPrice: number
  quantity: number
}

export interface PricingOnlyReportRow extends PricingOnlyItem {
  priceVariance: number
  totalVariance: number
  variancePercent: number
}

export function buildPricingOnlyReport(
  items: PricingOnlyItem[],
): PricingOnlyReportRow[] {
  return items.map((item) => {
    const priceVariance = item.actualPaidPrice - item.contractPrice
    return {
      ...item,
      priceVariance,
      totalVariance: priceVariance * item.quantity,
      variancePercent: safePct(priceVariance, item.contractPrice),
    }
  })
}
