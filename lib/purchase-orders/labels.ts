export function itemCountLabel(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`
}

export function poContractLabel(
  po: {
    isOffContract: boolean
    contract: { name: string } | null
  },
  lineContractNames: readonly (string | null | undefined)[] = [],
): string {
  if (po.contract) return po.contract.name
  if (po.isOffContract) return "Off-contract"
  const distinct = new Set(lineContractNames.filter((n): n is string => !!n))
  return distinct.size > 1 ? "Multiple contracts" : "On contract"
}
