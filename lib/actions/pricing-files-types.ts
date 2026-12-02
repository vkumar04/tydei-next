export interface ContractPricingItem {
  vendorItemNo: string
  description?: string
  category?: string
  unitPrice: number
  listPrice?: number
  uom?: string
  effectiveDate?: string
  expirationDate?: string
  carveOutPercent?: number
}
