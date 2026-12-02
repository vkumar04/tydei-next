export function optimizerContractProjectionTotal(
  opportunities: readonly { contractId: string; contractProjected: number | null }[],
): number {
  const byContract = new Map<string, number>()
  for (const o of opportunities) byContract.set(o.contractId, o.contractProjected ?? 0)
  return Array.from(byContract.values()).reduce((s, v) => s + v, 0)
}
