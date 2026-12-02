export interface CadenceTermLike {
  evaluationPeriod?: string | null
  paymentTiming?: string | null
}

export interface DerivedContractCadence {
  performancePeriod: string
  rebatePayPeriod: string
}

function modal(values: Array<string | null | undefined>): string | null {
  const counts = new Map<string, number>()
  const order: string[] = []
  for (const v of values) {
    if (!v) continue
    if (!counts.has(v)) order.push(v)
    counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  let best: string | null = null
  let bestCount = 0
  for (const v of order) {
    const c = counts.get(v) ?? 0
    if (c > bestCount) {
      best = v
      bestCount = c
    }
  }
  return best
}

export function deriveContractCadence(
  terms: readonly CadenceTermLike[] | null | undefined,
  stored: {
    performancePeriod?: string | null
    rebatePayPeriod?: string | null
  },
): DerivedContractCadence {
  const termList = terms ?? []
  const evalModal = modal(termList.map((t) => t.evaluationPeriod))
  const payModal = modal(termList.map((t) => t.paymentTiming))
  return {
    performancePeriod:
      evalModal ?? stored.performancePeriod ?? "monthly",
    rebatePayPeriod:
      payModal ?? stored.rebatePayPeriod ?? "quarterly",
  }
}
