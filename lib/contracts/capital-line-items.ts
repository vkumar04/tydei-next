import type { Contract, ContractCapitalLineItem } from "@/lib/generated/prisma/client"

export interface NormalizedCapitalLineItem {
  id: string
  description: string
  itemNumber: string | null
  serialNumber: string | null
  contractTotal: number
  initialSales: number
  interestRate: number
  termMonths: number
  paymentType: "fixed" | "variable"
  paymentCadence: "monthly" | "quarterly" | "semi_annual" | "annual"
}

type ContractWithLineItems = Pick<Contract, "id" | "name"> & {
  capitalLineItems?: ContractCapitalLineItem[]
}

export function normalizeCapitalLineItems(
  contract: ContractWithLineItems,
): NormalizedCapitalLineItem[] {
  const real = contract.capitalLineItems ?? []
  return real.map((r) => ({
    id: r.id,
    description: r.description,
    itemNumber: r.itemNumber,
    serialNumber: r.serialNumber,
    contractTotal: Number(r.contractTotal),
    initialSales: Number(r.initialSales ?? 0),
    interestRate: Number(r.interestRate ?? 0),
    termMonths: r.termMonths ?? 0,
    paymentType: (r.paymentType === "variable" ? "variable" : "fixed") as
      | "fixed"
      | "variable",
    paymentCadence: normalizeCadence(r.paymentCadence),
  }))
}

export function sumFinancedPrincipal(
  items: ReadonlyArray<Pick<NormalizedCapitalLineItem, "contractTotal" | "initialSales">>,
): number {
  return items.reduce(
    (acc, i) => acc + Math.max(0, i.contractTotal - i.initialSales),
    0,
  )
}

export function sumCapitalCost(
  items: ReadonlyArray<NormalizedCapitalLineItem>,
): number {
  return items.reduce((acc, i) => acc + i.contractTotal, 0)
}

export function sumInitialSales(
  items: ReadonlyArray<NormalizedCapitalLineItem>,
): number {
  return items.reduce((acc, i) => acc + i.initialSales, 0)
}

export function normalizeCadence(
  raw: string | null | undefined,
): "monthly" | "quarterly" | "semi_annual" | "annual" {
  if (raw === "quarterly" || raw === "semi_annual" || raw === "annual") {
    return raw
  }
  return "monthly"
}
