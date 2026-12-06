import { similarityRatio, normalizeVendorName } from "@/lib/vendors/similarity"

export type PayPeriod = "monthly" | "quarterly" | "semi_annual" | "annual"

export function deriveRebatePayPeriod(
  rebatePayPeriod: PayPeriod | null | undefined,
  terms:
    | ReadonlyArray<{
        evaluationPeriod?: PayPeriod | null
        paymentTiming?: PayPeriod | null
      }>
    | undefined,
): PayPeriod | undefined {
  if (rebatePayPeriod) return rebatePayPeriod
  const byEval = terms?.find((t) => t.evaluationPeriod)?.evaluationPeriod
  if (byEval) return byEval
  const byTiming = terms?.find((t) => t.paymentTiming)?.paymentTiming
  return byTiming ?? undefined
}

export interface VendorRow {
  id: string
  name: string
  displayName: string | null
}

export function matchOrCreateVendorId(
  vendorName: string,
  vendors: VendorRow[],
): string | null {
  const fragment = vendorName.trim().toLowerCase()
  if (!fragment) return null

  const fragmentNorm = normalizeVendorName(fragment)

  for (const v of vendors) {
    const a = v.name.toLowerCase()
    const b = (v.displayName ?? "").toLowerCase()
    if (a === fragment || (b && b === fragment)) return v.id
  }

  for (const v of vendors) {
    const a = normalizeVendorName(v.name)
    const b = v.displayName ? normalizeVendorName(v.displayName) : ""
    if (a === fragmentNorm || (b && b === fragmentNorm)) return v.id
  }

  const SIM_THRESHOLD = 0.7
  let best: { id: string; score: number } | null = null
  for (const v of vendors) {
    const aRaw = v.name.toLowerCase()
    const bRaw = (v.displayName ?? "").toLowerCase()
    const aNorm = normalizeVendorName(v.name)
    const bNorm = v.displayName ? normalizeVendorName(v.displayName) : ""
    const containment =
      aRaw.includes(fragment) ||
      fragment.includes(aRaw) ||
      (bRaw && (bRaw.includes(fragment) || fragment.includes(bRaw)))
        ? 0.2
        : 0
    const sim = Math.max(
      similarityRatio(fragmentNorm, aNorm),
      bNorm ? similarityRatio(fragmentNorm, bNorm) : 0,
    )
    const score = Math.min(1, sim + containment)
    if (score > (best?.score ?? 0)) {
      best = { id: v.id, score }
    }
  }
  if (best && best.score >= SIM_THRESHOLD) return best.id
  return null
}

export function extractedContractCategoryIds(input: {
  existingCategoryIds: readonly string[] | null | undefined
  labels: ReadonlyArray<string | null | undefined>
  resolved: Readonly<Record<string, ReadonlyArray<{ id: string }>>>
}): string[] {
  if ((input.existingCategoryIds ?? []).length > 0) return []
  const ids: string[] = []
  for (const label of input.labels) {
    const key = label?.trim()
    if (!key) continue
    for (const match of input.resolved[key] ?? []) {
      if (!ids.includes(match.id)) ids.push(match.id)
    }
  }
  return ids
}
