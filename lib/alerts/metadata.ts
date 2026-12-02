export interface OffContractMeta {
  po_id: string
  vendor_name: string
  item_count: number
  total_amount: number
  items: Array<{
    sku: string
    name: string
    quantity: number
    unitPrice: number
    contractPrice: number | null
  }>
}

export interface ExpiringContractMeta {
  contract_name: string
  contract_id: string
  vendor_name: string
  days_until_expiry: number
  expiration_date: string
  annual_value: number
}

export interface TierThresholdMeta {
  contract_name: string
  contract_id: string
  current_spend: number
  tier_threshold: number
  amount_needed: number
  target_tier: number
    tier_rebate: number
    tier_rebate_type: string
  period_end?: string
}

export interface RebateDueMeta {
  contract_name: string
  contract_id: string
  vendor_name: string
  amount: number
  period: string
  period_id: string
}

export interface PaymentDueMeta {
  contract_name: string
  contract_id: string
  vendor_name: string
  amount: number
  due_date: string
}

export type AlertMetadata =
  | OffContractMeta
  | ExpiringContractMeta
  | TierThresholdMeta
  | RebateDueMeta
  | PaymentDueMeta
