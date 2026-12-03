export type VendorSpendSourceKind = "deal_estimate" | "facility_purchases" | "vendor_cog" | "manual"

export interface VendorSpendSource {
  kind: VendorSpendSourceKind
  sublabel: string
  sourceNote: string
  editable: boolean
}

export function vendorSpendSource(input: {
  twoWay: boolean
  hasData: boolean
  seededFromDeal: boolean
}): VendorSpendSource {
  if (input.seededFromDeal) {
    return {
      kind: "deal_estimate",
      sublabel: "Pre-filled from your deal estimate — editable",
      sourceNote: "· from your deal estimate (editable)",
      editable: true,
    }
  }
  if (input.hasData && input.twoWay) {
    return {
      kind: "facility_purchases",
      sublabel: "The facility's purchases from you, last 12 months (two-way sync)",
      sourceNote: "· the facility's purchases from you (two-way sync)",
      editable: false,
    }
  }
  if (input.hasData) {
    return {
      kind: "vendor_cog",
      sublabel: "Your sales to this facility, last 12 months (your COG data)",
      sourceNote: "· your COG data for this facility (editable)",
      editable: true,
    }
  }
  return {
    kind: "manual",
    sublabel: "Manual assumption — enter it under Financial Assumptions",
    sourceNote: "· your estimate",
    editable: true,
  }
}
