export interface VendorInvoiceDraftInput {
  itemNumber: string
  description: string
  quantity: string
  uom: string
  unitPrice: string
}

export interface VendorInvoiceDraftLine {
  itemNumber: string
  description: string
  quantity: number
  uom: string
  unitPrice: number
}

export type VendorInvoiceDraftState =
  | { kind: "empty" }
  | { kind: "complete"; line: VendorInvoiceDraftLine }
  | { kind: "incomplete"; message: string }

export const DEFAULT_DRAFT_QUANTITY = "1"

export function vendorInvoiceDraftState(draft: VendorInvoiceDraftInput): VendorInvoiceDraftState {
  const itemNumber = draft.itemNumber.trim()
  const description = draft.description.trim()
  const priceText = draft.unitPrice.trim()
  const quantityText = draft.quantity.trim()
  const quantityUntouched = quantityText === "" || quantityText === DEFAULT_DRAFT_QUANTITY
  if (!itemNumber && !description && priceText === "" && quantityUntouched) return { kind: "empty" }
  const quantity = Math.round(Number(draft.quantity))
  if (!itemNumber || !Number.isFinite(quantity) || quantity === 0) {
    return { kind: "incomplete", message: "A line needs an item number and a non-zero quantity." }
  }
  const unitPrice = Number(priceText)
  if (priceText === "" || !Number.isFinite(unitPrice) || unitPrice < 0) {
    return { kind: "incomplete", message: "A line needs a unit price." }
  }
  return {
    kind: "complete",
    line: { itemNumber, description, quantity, uom: draft.uom, unitPrice },
  }
}

export const UNFINISHED_LINE_MESSAGE =
  "You started a line item but did not add it. Finish it and choose Add, or clear it, before submitting."
