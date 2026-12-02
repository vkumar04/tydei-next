export interface NetRebateInput {
  gross: number
  adminFeePercent?: number | null | undefined
}

export interface NetRebateResult {
  gross: number
  adminFee: number
  net: number
  appliedRate: number
}

export function computeNetRebate(input: NetRebateInput): NetRebateResult {
  const gross = Number.isFinite(input.gross) ? input.gross : 0
  const rawRate = input.adminFeePercent
  if (rawRate == null) {
    return { gross, adminFee: 0, net: gross, appliedRate: 0 }
  }
  const rate = Math.max(0, Number(rawRate))
  if (rate === 0) {
    return { gross, adminFee: 0, net: gross, appliedRate: 0 }
  }
  if (gross < 0) {
    return { gross, adminFee: 0, net: gross, appliedRate: rate }
  }
  const adminFee = gross * rate
  return {
    gross,
    adminFee,
    net: gross - adminFee,
    appliedRate: rate,
  }
}

export function sumNetRebate(
  rows: readonly NetRebateInput[],
): NetRebateResult {
  let gross = 0
  let adminFee = 0
  for (const r of rows) {
    const res = computeNetRebate(r)
    gross += res.gross
    adminFee += res.adminFee
  }
  return {
    gross,
    adminFee,
    net: gross - adminFee,
    appliedRate: gross > 0 ? adminFee / gross : 0,
  }
}
