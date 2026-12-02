import {
  analyzePriceDiscrepancies,
  type InvoiceLineForVariance as ContractInvoiceLine,
} from "@/lib/contracts/price-variance"

export interface InvoiceLineForVariance {
  id: string
  contractId: string
  vendorItemNo: string
  invoicePrice: number
  invoiceQuantity: number
}

export interface VarianceRow {
  invoiceLineItemId: string
  contractId: string
  contractPrice: number
  actualPrice: number
  variancePercent: number
  variance: number
  severity: "acceptable" | "warning" | "critical"
}

export interface ComputeInvoiceVariancesInput {
  lineItems: InvoiceLineForVariance[]
  priceLookup: Map<string, number>
}

export function computeInvoiceVariances(
  input: ComputeInvoiceVariancesInput,
): VarianceRow[] {
  const { lineItems, priceLookup } = input

  const adapted: ContractInvoiceLine[] = lineItems.map((li) => ({
    id: li.id,
    contractId: li.contractId,
    vendorItemNo: li.vendorItemNo,
    actualPrice: li.invoicePrice,
    quantity: li.invoiceQuantity,
  }))

  const analysis = analyzePriceDiscrepancies(adapted, priceLookup)

  const rows: VarianceRow[] = []
  for (const a of analysis.lines) {
    if (a.variancePercent === 0) continue

    rows.push({
      invoiceLineItemId: a.line.id,
      contractId: a.line.contractId,
      contractPrice: a.contractPrice,
      actualPrice: a.line.actualPrice,
      variancePercent: a.variancePercent,
      variance: a.dollarImpact,
      severity: a.severity,
    })
  }

  return rows
}
