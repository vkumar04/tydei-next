import { formatCurrency } from "@/lib/formatting"

export type VendorSpendSourceKind = "deal_estimate" | "facility_purchases" | "vendor_cog" | "manual"

export interface VendorSpendSource {
  kind: VendorSpendSourceKind
  sublabel: string
  sourceNote: string
  assumptionsSentence: string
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
      assumptionsSentence: "Your spend is pre-filled from your deal estimate and can be edited.",
      editable: true,
    }
  }
  if (input.hasData && input.twoWay) {
    return {
      kind: "facility_purchases",
      sublabel: "The facility's purchases from you, last 12 months (two-way sync)",
      sourceNote: "· the facility's purchases from you (two-way sync)",
      assumptionsSentence:
        "Your spend is the facility's purchases from you over the last 12 months (two-way sync).",
      editable: false,
    }
  }
  if (input.hasData) {
    return {
      kind: "vendor_cog",
      sublabel: "Your sales to this facility, last 12 months (your COG data)",
      sourceNote: "· your COG data for this facility (editable)",
      assumptionsSentence:
        "Your spend is your own COG data for this facility over the last 12 months and can be edited.",
      editable: true,
    }
  }
  return {
    kind: "manual",
    sublabel: "Manual assumption — enter it under Financial Assumptions",
    sourceNote: "· your estimate",
    assumptionsSentence: "Enter your spend at this facility.",
    editable: true,
  }
}

export function vendorAssumptionsDescription(source: VendorSpendSource, twoWay: boolean): string {
  return twoWay
    ? `${source.assumptionsSentence} Case volume comes from the facility's shared data (two-way connection); annual cases can be overridden. Set the few figures only you know — every number recalculates instantly.`
    : `One-way connection — facility actuals are not shared with your organization. ${source.assumptionsSentence} Enter your own assumptions for the rest; every number recalculates instantly.`
}

export function uncategorizedShareNote(uncategorizedSpend: number): string {
  return `${formatCurrency(uncategorizedSpend)} uncategorized, not in share`
}
