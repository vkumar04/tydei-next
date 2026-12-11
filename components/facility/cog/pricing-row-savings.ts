import { onContractListSavings } from "@/lib/cog/savings"

export type PricingRowListSavings = { amount: number; pct: number | null }

type PriceValue = string | number | null | undefined

function toPrice(value: PriceValue): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function pricingRowListSavings(row: {
  listPrice: PriceValue
  contractPrice: PriceValue
}): PricingRowListSavings | null {
  const list = toPrice(row.listPrice)
  const contract = toPrice(row.contractPrice)
  if (list === null || contract === null) return null
  const amount = onContractListSavings({ listPrice: list, contractPrice: contract, quantity: 1 })
  return { amount, pct: list > 0 ? (amount / list) * 100 : null }
}
