"use client"

// read-only-guard-skip: opened only from the invoice control bar New invoice button, which sits inside ReadOnlyGuard

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DollarSign, Plus, Send, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { submitVendorInvoice } from "@/lib/actions/vendor-invoices"
import { queryKeys } from "@/lib/query-keys"
import { getVendorFacilities } from "@/lib/actions/vendor-purchase-orders"
import { newRowKey } from "@/hooks/use-row-keys"
import { roundToCents } from "@/lib/money/round"
import type { SubmitVendorInvoiceInput } from "@/lib/validators/vendor-invoices"
import {
  UNFINISHED_LINE_MESSAGE,
  vendorInvoiceDraftState,
} from "@/lib/invoices/vendor-invoice-draft"

export interface VendorInvoiceSubmitDialogProps {
  vendorId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface SubmitLine {
  key: string
  itemNumber: string
  description: string
  quantity: number
  uom: string
  unitPrice: number
}

interface SubmitForm {
  invoiceNumber: string
  facilityId: string
  invoiceDate: string
  poNumber: string
  amount: string
  notes: string
  lines: SubmitLine[]
}

const UOMS = ["EA", "BX", "CS", "PK", "KT"]

const EMPTY_FORM: SubmitForm = {
  invoiceNumber: "",
  facilityId: "",
  invoiceDate: "",
  poNumber: "",
  amount: "",
  notes: "",
  lines: [],
}

const EMPTY_DRAFT = { itemNumber: "", description: "", quantity: "1", uom: "EA", unitPrice: "" }

export function VendorInvoiceSubmitDialog({
  vendorId,
  open,
  onOpenChange,
}: VendorInvoiceSubmitDialogProps) {
  const [form, setForm] = useState<SubmitForm>(EMPTY_FORM)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const queryClient = useQueryClient()

  const { data: facilities = [] } = useQuery({
    queryKey: queryKeys.vendorPurchaseOrders.facilities(vendorId),
    queryFn: () => getVendorFacilities(vendorId),
    enabled: open,
  })

  const submit = useMutation({
    mutationFn: async (input: SubmitVendorInvoiceInput) => {
      const result = await submitVendorInvoice(input)
      if (!result.ok) throw new Error(result.error)
      return result.data
    },
    onSuccess: (result) => {
      toast.success(`Invoice ${result.invoiceNumber} submitted`, {
        description: "The facility validates it against its contracts during review.",
      })
      if (result.warning) toast.warning(result.warning)
      queryClient.invalidateQueries({ queryKey: queryKeys.invoices.all })
      onOpenChange(false)
      setForm(EMPTY_FORM)
      setDraft(EMPTY_DRAFT)
    },
    onError: (err) => {
      toast.error(clientErrorMessage(err, "Failed to submit invoice"))
    },
  })

  const lineTotal = roundToCents(
    form.lines.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0),
  )
  const hasLines = form.lines.length > 0
  const draftComplete = vendorInvoiceDraftState(draft).kind === "complete"

  function addLine() {
    const state = vendorInvoiceDraftState(draft)
    if (state.kind !== "complete") {
      toast.error(
        state.kind === "incomplete"
          ? state.problem
          : "A line needs an item number and a non-zero quantity.",
      )
      return
    }
    setForm((f) => ({
      ...f,
      lines: [...f.lines, { key: newRowKey("vline"), ...state.line }],
    }))
    setDraft(EMPTY_DRAFT)
  }

  function handleSubmit() {
    const draftState = vendorInvoiceDraftState(draft)
    if (draftState.kind === "incomplete") {
      toast.error(`${UNFINISHED_LINE_MESSAGE} ${draftState.problem}`)
      return
    }
    const lines =
      draftState.kind === "complete"
        ? [...form.lines, { key: newRowKey("vline"), ...draftState.line }]
        : form.lines
    const submitAmount =
      lines.length > 0 && form.amount === ""
        ? roundToCents(lines.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0))
        : Number(form.amount)
    if (
      !form.invoiceNumber.trim() ||
      !form.facilityId ||
      !Number.isFinite(submitAmount) ||
      submitAmount <= 0
    ) {
      toast.error("Please fill in invoice number, facility, and a positive amount.")
      return
    }
    if (draftState.kind === "complete") {
      setForm((f) => ({ ...f, lines }))
      setDraft(EMPTY_DRAFT)
    }
    submit.mutate({
      invoiceNumber: form.invoiceNumber.trim(),
      facilityId: form.facilityId,
      totalAmount: submitAmount,
      invoiceDate: form.invoiceDate || undefined,
      poNumber: form.poNumber.trim() || undefined,
      notes: form.notes || undefined,
      lineItems:
        lines.length > 0
          ? lines.map((li) => ({
              inventoryDescription: li.description || li.itemNumber,
              vendorItemNo: li.itemNumber,
              invoicePrice: li.unitPrice,
              invoiceQuantity: li.quantity,
              uom: li.uom,
            }))
          : undefined,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Submit New Invoice</DialogTitle>
          <DialogDescription>
            Enter the invoice and its line items. Lines are validated against
            contract pricing and the purchase order, and the facility reviews
            the result.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="invoice-number">Invoice Number</Label>
              <Input
                id="invoice-number"
                placeholder="e.g. INV-2026-001"
                value={form.invoiceNumber}
                onChange={(e) =>
                  setForm((f) => ({ ...f, invoiceNumber: e.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invoice-date">Invoice Date</Label>
              <Input
                id="invoice-date"
                type="date"
                value={form.invoiceDate}
                onChange={(e) =>
                  setForm((f) => ({ ...f, invoiceDate: e.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="facility-id">Facility</Label>
              <Select
                value={form.facilityId}
                onValueChange={(value) =>
                  setForm((f) => ({ ...f, facilityId: value }))
                }
              >
                <SelectTrigger id="facility-id">
                  <SelectValue placeholder={
                    facilities.length === 0
                      ? "No facilities available — you must have a contract or PO with a facility before invoicing."
                      : "Select a facility"
                  } />
                </SelectTrigger>
                <SelectContent>
                  {facilities.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="invoice-po">PO Number (optional)</Label>
              <Input
                id="invoice-po"
                placeholder="e.g. PO-00003"
                value={form.poNumber}
                onChange={(e) =>
                  setForm((f) => ({ ...f, poNumber: e.target.value }))
                }
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Line Items</Label>
            {hasLines && (
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item #</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="w-16">Qty</TableHead>
                      <TableHead className="w-16">UoM</TableHead>
                      <TableHead className="w-24">Unit Price</TableHead>
                      <TableHead className="w-24">Extended</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {form.lines.map((li) => (
                      <TableRow key={li.key}>
                        <TableCell className="tabular-nums text-sm">{li.itemNumber}</TableCell>
                        <TableCell className="text-sm">{li.description}</TableCell>
                        <TableCell>{li.quantity}</TableCell>
                        <TableCell>{li.uom}</TableCell>
                        <TableCell>${li.unitPrice.toFixed(2)}</TableCell>
                        <TableCell>${(li.quantity * li.unitPrice).toFixed(2)}</TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Remove ${li.itemNumber}`}
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                lines: f.lines.filter((l) => l.key !== li.key),
                              }))
                            }
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-3 sm:grid-cols-7">
              <Input
                aria-label="Item number"
                placeholder="Item #"
                className="h-8 text-sm"
                value={draft.itemNumber}
                onChange={(e) => setDraft((d) => ({ ...d, itemNumber: e.target.value }))}
              />
              <Input
                aria-label="Description"
                placeholder="Description"
                className="h-8 text-sm sm:col-span-2"
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
              />
              <Input
                aria-label="Quantity"
                type="number"
                placeholder="Qty"
                className="h-8 text-sm"
                value={draft.quantity}
                onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value }))}
              />
              <Select
                value={draft.uom}
                onValueChange={(v) => setDraft((d) => ({ ...d, uom: v }))}
              >
                <SelectTrigger className="h-8 text-sm" aria-label="Unit of measure">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UOMS.map((u) => (
                    <SelectItem key={u} value={u}>
                      {u}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label="Unit price"
                type="number"
                step="0.01"
                placeholder="Unit price"
                className="h-8 text-sm"
                value={draft.unitPrice}
                onChange={(e) => setDraft((d) => ({ ...d, unitPrice: e.target.value }))}
              />
              <Button size="sm" className="h-8" onClick={addLine} aria-label="Add line">
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              An invoice without line items can be submitted, but it cannot be
              validated against contract pricing.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="invoice-amount">Total Amount</Label>
            <div className="relative">
              <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="invoice-amount"
                type="number"
                placeholder={hasLines ? lineTotal.toFixed(2) : "0.00"}
                className="pl-9"
                value={form.amount}
                onChange={(e) =>
                  setForm((f) => ({ ...f, amount: e.target.value }))
                }
              />
            </div>
            {hasLines && (
              <p className="text-xs text-muted-foreground">
                Lines add up to ${lineTotal.toFixed(2)}. Leave blank to use that
                total; a different total is flagged for the facility.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="invoice-notes">Notes (optional)</Label>
            <Textarea
              id="invoice-notes"
              placeholder="Additional notes or reference numbers"
              rows={2}
              value={form.notes}
              onChange={(e) =>
                setForm((f) => ({ ...f, notes: e.target.value }))
              }
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submit.isPending}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={
              submit.isPending ||
              !form.invoiceNumber ||
              !form.facilityId ||
              (!form.amount && !hasLines && !draftComplete)
            }
          >
            <Send className="mr-2 h-4 w-4" />
            {submit.isPending ? "Submitting…" : "Submit Invoice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
