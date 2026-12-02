export interface CompareContract {
  id: string
  name: string
  vendorName: string
  contractType: string
  status: string
  effectiveDate: Date
  expirationDate: Date
  totalValue: number
  rebateEarned: number
  spend: number
}

export interface CompareRow {
  label: string
  values: string[]
}

export function buildCompareRows(contracts: CompareContract[]): CompareRow[] {
  const fmtMoney = (n: number): string => `$${n.toLocaleString()}`
  const fmtDate = (d: Date): string => d.toISOString().slice(0, 10)

  return [
    { label: "Vendor", values: contracts.map((c) => c.vendorName) },
    {
      label: "Type",
      values: contracts.map((c) => c.contractType.replace(/_/g, " ")),
    },
    { label: "Status", values: contracts.map((c) => c.status) },
    {
      label: "Effective",
      values: contracts.map((c) => fmtDate(c.effectiveDate)),
    },
    {
      label: "Expires",
      values: contracts.map((c) => fmtDate(c.expirationDate)),
    },
    {
      label: "Total Value",
      values: contracts.map((c) => fmtMoney(c.totalValue)),
    },
    { label: "Spend", values: contracts.map((c) => fmtMoney(c.spend)) },
    {
      label: "Rebate Earned",
      values: contracts.map((c) => fmtMoney(c.rebateEarned)),
    },
  ]
}
