import { meetsBundleMinimum } from "@/lib/contracts/tie-in-compliance"

export interface VendorTieInSelfPosition {
  vendorId: string
  vendorName: string
  minimumSpend: number
  rebateContribution: number
  currentSpend: number
  metPct: number
  compliant: boolean
}

export function vendorTieInSelfPosition(input: {
  vendorId: string
  vendorName: string
  minimumSpend: number
  rebateContribution: number
  currentSpend: number
}): VendorTieInSelfPosition {
  return {
    ...input,
    metPct:
      input.minimumSpend > 0
        ? Math.min(100, (input.currentSpend / input.minimumSpend) * 100)
        : 100,
    compliant: meetsBundleMinimum(input.currentSpend, input.minimumSpend),
  }
}
