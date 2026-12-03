"use client"

import { keyedBy, keyedStrings } from "@/lib/utils/keyed-list"
import { newRowKey } from "@/hooks/use-row-keys"
import { useRef, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Zap,
  ScanLine,
  Plus,
  FileText,
  Building2,
  Hash,
  Ban,
  Package,
  DollarSign,
  RefreshCw,
  CheckCircle2,
  Upload,
  AlertTriangle,
  X,
} from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useImportInvoice } from "@/hooks/use-invoices"
import {
  importInvoice as importInvoiceAction,
  lookupInvoicePurchaseOrders,
} from "@/lib/actions/invoices"
import {
  edi810SignedLine,
  edi810Totals,
  parseEdi810,
  type Edi810LineItem,
  type Edi810ParseResult,
} from "@/lib/invoices/edi-810-parser"
import type { PurchaseOrderLookup } from "@/lib/invoices/action-types"
import { Checkbox } from "@/components/ui/checkbox"
import {
  extractedInvoiceSchema,
  type ExtractedInvoiceData,
} from "@/lib/ai/invoice-extract-schema"
import { toast } from "sonner"
import { roundToCents } from "@/lib/money/round"

interface Vendor {
  id: string
  name: string
}

interface InvoiceImportDialogProps {
  facilityId: string
  vendors: Vendor[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onComplete: () => void
}

type ImportMethod = "manual" | "edi" | "ocr" | null

const MAX_OCR_BYTES = 25 * 1024 * 1024

interface ManualLineItem {
  _uid: string
  lineNumber: number
  itemNumber: string
  description: string
  quantity: number
  unitOfMeasure: string
  unitPrice: number
  extendedPrice: number
}

function computeTotal(
  subtotal: string,
  tax: string,
  shipping: string,
  discount: string
): string {
  return (
    parseFloat(subtotal || "0") +
    parseFloat(tax || "0") +
    parseFloat(shipping || "0") -
    parseFloat(discount || "0")
  ).toFixed(2)
}

function matchVendorByName(
  vendors: Vendor[],
  name: string | null | undefined
): Vendor | undefined {
  const needle = (name ?? "").trim().toLowerCase()
  if (!needle) return undefined
  return vendors.find((v) => v.name.trim().toLowerCase() === needle)
}

const UOM_OPTIONS = [
  { value: "EA", label: "EA (Each)" },
  { value: "BX", label: "BX (Box)" },
  { value: "CS", label: "CS (Case)" },
  { value: "PK", label: "PK (Pack)" },
  { value: "KT", label: "KT (Kit)" },
]

const EMPTY_LINE_ITEM = {
  itemNumber: "",
  description: "",
  quantity: 1,
  unitOfMeasure: "EA",
  unitPrice: 0,
}

function ediLinePayload(line: Edi810LineItem): { invoicePrice: number; invoiceQuantity: number } {
  const signed = edi810SignedLine(line)
  return { invoicePrice: signed.unitPrice, invoiceQuantity: signed.quantity }
}

function signedQuantity(value: number | null | undefined): number {
  const rounded = Math.round(value ?? 1)
  return rounded === 0 ? 1 : rounded
}

const EMPTY_MANUAL_INVOICE = {
  invoiceNumber: "",
  invoiceDate: "",
  vendor: "",
  poNumber: "",
  lineItems: [] as ManualLineItem[],
  subtotal: "",
  taxAmount: "",
  shippingAmount: "",
  discountAmount: "",
  totalAmount: "",
  notes: "",
}

export function InvoiceImportDialog({
  facilityId,
  vendors,
  open,
  onOpenChange,
  onComplete,
}: InvoiceImportDialogProps) {
  const importInvoice = useImportInvoice()
  const queryClient = useQueryClient()
  const [importMethod, setImportMethod] = useState<ImportMethod>(null)

  const [manualInvoice, setManualInvoice] = useState({ ...EMPTY_MANUAL_INVOICE })

  const [currentLineItem, setCurrentLineItem] = useState({ ...EMPTY_LINE_ITEM })

  const [ocrExtracting, setOcrExtracting] = useState(false)
  const ocrInputRef = useRef<HTMLInputElement>(null)

  const [ediFileName, setEdiFileName] = useState("")
  const [ediResult, setEdiResult] = useState<Edi810ParseResult | null>(null)
  const [ediVendorSel, setEdiVendorSel] = useState<Record<number, string>>({})
  const [ediImporting, setEdiImporting] = useState(false)
  const [ediPoLookup, setEdiPoLookup] = useState<Record<string, PurchaseOrderLookup>>({})
  const [ediUnlinkPo, setEdiUnlinkPo] = useState<Record<number, boolean>>({})
  const ediInputRef = useRef<HTMLInputElement>(null)

  const resetForm = () => {
    setManualInvoice({ ...EMPTY_MANUAL_INVOICE })
    setCurrentLineItem({ ...EMPTY_LINE_ITEM })
    setOcrExtracting(false)
    setEdiFileName("")
    setEdiResult(null)
    setEdiVendorSel({})
    setEdiImporting(false)
    setEdiPoLookup({})
    setEdiUnlinkPo({})
  }

  const handleClose = (open: boolean) => {
    if (!open) {
      setImportMethod(null)
      resetForm()
    }
    onOpenChange(open)
  }

  const handleProcessImport = async () => {
    if (
      !manualInvoice.invoiceNumber ||
      !manualInvoice.vendor ||
      manualInvoice.lineItems.length === 0
    ) {
      toast.error("Please fill in required fields and add at least one line item")
      return
    }

    const validLineItems = manualInvoice.lineItems.filter(
      (li) => (li.description || li.itemNumber).trim().length > 0
    )
    if (validLineItems.length === 0) {
      toast.error("Line items need a description or item number")
      return
    }

    try {
      await importInvoice.mutateAsync({
        facilityId,
        vendorId: manualInvoice.vendor,
        invoiceNumber: manualInvoice.invoiceNumber,
        invoiceDate:
          manualInvoice.invoiceDate || new Date().toISOString().split("T")[0],
        poNumber: manualInvoice.poNumber.trim() || undefined,
        taxAmount: parseFloat(manualInvoice.taxAmount || "0") || 0,
        shippingAmount: parseFloat(manualInvoice.shippingAmount || "0") || 0,
        discountAmount: parseFloat(manualInvoice.discountAmount || "0") || 0,
        notes: manualInvoice.notes.trim() || undefined,
        lineItems: validLineItems.map((li) => ({
          inventoryDescription: li.description || li.itemNumber,
          vendorItemNo: li.itemNumber || undefined,
          invoicePrice: li.unitPrice,
          invoiceQuantity: li.quantity,
          uom: li.unitOfMeasure || undefined,
        })),
      })
      onComplete()
      handleClose(false)
    } catch {
      return
    }
  }

  const addLineItem = () => {
    if (
      currentLineItem.itemNumber &&
      currentLineItem.unitPrice > 0 &&
      currentLineItem.quantity !== 0
    ) {
      const extendedPrice = currentLineItem.quantity * currentLineItem.unitPrice
      const newLineItem: ManualLineItem = {
        _uid: newRowKey("line"),
        lineNumber: manualInvoice.lineItems.length + 1,
        itemNumber: currentLineItem.itemNumber,
        description: currentLineItem.description,
        quantity: currentLineItem.quantity,
        unitOfMeasure: currentLineItem.unitOfMeasure,
        unitPrice: currentLineItem.unitPrice,
        extendedPrice,
      }
      const newSubtotal = (
        parseFloat(manualInvoice.subtotal || "0") + extendedPrice
      ).toFixed(2)
      setManualInvoice((prev) => ({
        ...prev,
        lineItems: [...prev.lineItems, newLineItem],
        subtotal: newSubtotal,
        totalAmount: computeTotal(
          newSubtotal,
          prev.taxAmount,
          prev.shippingAmount,
          prev.discountAmount
        ),
      }))
      setCurrentLineItem({ ...EMPTY_LINE_ITEM })
    }
  }

  const removeLineItem = (idx: number) => {
    const item = manualInvoice.lineItems[idx]
    setManualInvoice((prev) => {
      const newSubtotal = (
        parseFloat(prev.subtotal || "0") - item.extendedPrice
      ).toFixed(2)
      return {
        ...prev,
        lineItems: prev.lineItems.filter((_, i) => i !== idx),
        subtotal: newSubtotal,
        totalAmount: computeTotal(
          newSubtotal,
          prev.taxAmount,
          prev.shippingAmount,
          prev.discountAmount
        ),
      }
    })
  }

  const applyExtracted = (extracted: ExtractedInvoiceData) => {
    const matchedVendor = matchVendorByName(vendors, extracted.vendorName)
    const lineItems: ManualLineItem[] = (extracted.lineItems ?? [])
      .filter(
        (li) =>
          (li.description ?? "").trim().length > 0 ||
          (li.vendorItemNo ?? "").trim().length > 0
      )
      .map((li, i) => {
        const rawPrice = li.unitPrice ?? 0
        const quantity =
          rawPrice < 0 ? -signedQuantity(li.quantity) : signedQuantity(li.quantity)
        const unitPrice = Math.abs(rawPrice)
        return {
          _uid: newRowKey("line"),
          lineNumber: i + 1,
          itemNumber: li.vendorItemNo ?? "",
          description: li.description ?? "",
          quantity,
          unitOfMeasure: "",
          unitPrice,
          extendedPrice: roundToCents(quantity * unitPrice),
        }
      })
    const subtotal = lineItems
      .reduce((sum, li) => sum + li.extendedPrice, 0)
      .toFixed(2)
    const taxAmount = extracted.tax != null ? extracted.tax.toFixed(2) : ""
    const shippingAmount =
      extracted.shipping != null ? extracted.shipping.toFixed(2) : ""
    const discountAmount =
      extracted.discount != null ? Math.abs(extracted.discount).toFixed(2) : ""

    setManualInvoice({
      ...EMPTY_MANUAL_INVOICE,
      invoiceNumber: extracted.invoiceNumber ?? "",
      invoiceDate: extracted.invoiceDate ?? "",
      vendor: matchedVendor?.id ?? "",
      poNumber: extracted.poNumber ?? "",
      lineItems,
      subtotal,
      taxAmount,
      shippingAmount,
      discountAmount,
      totalAmount: computeTotal(subtotal, taxAmount, shippingAmount, discountAmount),
    })
    setImportMethod("manual")
    if (!matchedVendor && extracted.vendorName) {
      toast.warning(
        `Vendor "${extracted.vendorName}" is not in your vendor list — select one manually.`
      )
    } else {
      toast.success("Invoice extracted — review the fields, then import.")
    }
  }

  const handleOcrFile = async (file: File) => {
    const isPdf =
      file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf"
    if (!isPdf) {
      toast.error("OCR import only supports PDF files.")
      return
    }
    if (file.size > MAX_OCR_BYTES) {
      toast.error(
        `File is ${(file.size / (1024 * 1024)).toFixed(1)}MB — maximum size is 25MB.`
      )
      return
    }
    setOcrExtracting(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await fetch("/api/ai/extract-invoice", {
        method: "POST",
        body: formData,
      })
      const json = (await res.json().catch(() => null)) as {
        extracted?: unknown
        error?: string
        details?: string
      } | null
      if (!res.ok || !json?.extracted) {
        throw new Error(
          json?.details || json?.error || `Extraction failed (HTTP ${res.status})`
        )
      }
      const extracted = extractedInvoiceSchema.parse(json.extracted)
      applyExtracted(extracted)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to extract invoice from PDF"
      )
    } finally {
      setOcrExtracting(false)
    }
  }

  const handleEdiFile = async (file: File) => {
    try {
      const text = await file.text()
      const result = parseEdi810(text)
      if (result.invoices.length === 0) {
        toast.error(
          `Could not parse EDI 810 file: ${result.errors.slice(0, 3).join(" ") || "no invoices found."}`
        )
        return
      }
      const sel: Record<number, string> = {}
      result.invoices.forEach((inv, i) => {
        const matched = matchVendorByName(vendors, inv.vendorName)
        if (matched) sel[i] = matched.id
      })
      setEdiFileName(file.name)
      setEdiResult(result)
      setEdiVendorSel(sel)
      setEdiUnlinkPo({})
      setEdiPoLookup({})
      const poNumbers = result.invoices
        .map((inv) => inv.poNumber)
        .filter((n): n is string => !!n)
      if (poNumbers.length > 0) {
        const lookups = await lookupInvoicePurchaseOrders(poNumbers)
        setEdiPoLookup(Object.fromEntries(lookups.map((l) => [l.poNumber, l])))
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to read EDI file"
      )
    }
  }

  const handleEdiImport = async () => {
    if (!ediResult) return
    const unmatched = ediResult.invoices.filter((_, i) => !ediVendorSel[i])
    if (unmatched.length > 0) {
      toast.error(
        `Select a vendor for ${unmatched.length === 1 ? "invoice " + unmatched[0].invoiceNumber : `${unmatched.length} invoices`} before importing.`
      )
      return
    }
    const unknownPo = ediResult.invoices.filter(
      (inv, i) =>
        inv.poNumber && ediPoLookup[inv.poNumber]?.found === false && !ediUnlinkPo[i]
    )
    if (unknownPo.length > 0) {
      toast.error(
        `Purchase order ${unknownPo[0].poNumber} on invoice ${unknownPo[0].invoiceNumber} was not found. Fix the PO number in the file, or tick "Import without a PO link" for that invoice.`
      )
      return
    }

    setEdiImporting(true)
    const failures: string[] = []
    let imported = 0
    let findings = 0
    for (let i = 0; i < ediResult.invoices.length; i++) {
      const inv = ediResult.invoices[i]
      const lineItems = inv.lineItems.map((li, n) => ({
        ...ediLinePayload(li),
        inventoryDescription:
          (li.description ?? "").trim() ||
          (li.vendorItemNo ?? "").trim() ||
          `Line ${n + 1}`,
        vendorItemNo: li.vendorItemNo ?? undefined,
        uom: li.uom ?? undefined,
      }))
      const base = {
        facilityId,
        vendorId: ediVendorSel[i],
        invoiceNumber: inv.invoiceNumber,
        invoiceDate:
          inv.invoiceDate ?? new Date().toISOString().split("T")[0],
        lineItems,
        taxAmount: inv.taxAmount,
        shippingAmount: inv.chargeAmount,
        discountAmount: inv.allowanceAmount,
        statedTotal: inv.totalAmount ?? undefined,
      }
      try {
        const result = await importInvoiceAction({
          ...base,
          poNumber: inv.poNumber ?? undefined,
          unlinkMissingPo: ediUnlinkPo[i] === true,
        })
        if (result.ok) {
          imported++
          findings += result.data.findingCount
          if (result.data.validationError) {
            failures.push(
              `${inv.invoiceNumber}: imported, but validation did not run (${result.data.validationError})`
            )
          }
        } else {
          failures.push(`${inv.invoiceNumber}: ${result.error}`)
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unknown error"
        failures.push(`${inv.invoiceNumber}: ${msg}`)
      }
    }
    setEdiImporting(false)

    if (imported > 0) {
      queryClient.invalidateQueries({ queryKey: queryKeys.invoices.all })
    }
    if (failures.length === 0) {
      const message = `Imported ${imported} invoice${imported === 1 ? "" : "s"} from ${ediFileName}`
      if (findings > 0) {
        toast.warning(`${message} — ${findings} finding${findings === 1 ? "" : "s"} to review`)
      } else {
        toast.success(message)
      }
      onComplete()
      handleClose(false)
    } else {
      toast.error(
        `Imported ${imported}, ${failures.length} with problems: ${failures.slice(0, 2).join("; ")}`,
        { duration: 15_000 }
      )
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import New Invoices</DialogTitle>
          <DialogDescription>
            Import via EDI 810, OCR scan of a PDF invoice, or manual entry —
            the system compares line items against contract pricing to detect
            discrepancies.
          </DialogDescription>
        </DialogHeader>

        {!importMethod ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-6">
            <button
              onClick={() => setImportMethod("edi")}
              className="flex flex-col items-center gap-3 p-6 rounded-lg border-2 border-dashed hover:border-primary hover:bg-muted/50 transition-colors"
            >
              <div className="p-3 rounded-full bg-blue-100 dark:bg-blue-900">
                <Zap className="h-6 w-6 text-blue-600" />
              </div>
              <div className="text-center">
                <p className="font-medium">EDI Import</p>
                <p className="text-sm text-muted-foreground">
                  Upload an X12 810 invoice file
                </p>
              </div>
            </button>

            <button
              onClick={() => setImportMethod("ocr")}
              className="flex flex-col items-center gap-3 p-6 rounded-lg border-2 border-dashed hover:border-primary hover:bg-muted/50 transition-colors"
            >
              <div className="p-3 rounded-full bg-green-100 dark:bg-green-900">
                <ScanLine className="h-6 w-6 text-green-600 dark:text-green-400" />
              </div>
              <div className="text-center">
                <p className="font-medium">OCR Scan</p>
                <p className="text-sm text-muted-foreground">
                  Extract from a PDF invoice with AI
                </p>
              </div>
            </button>

            <button
              onClick={() => setImportMethod("manual")}
              className="flex flex-col items-center gap-3 p-6 rounded-lg border-2 border-dashed hover:border-primary hover:bg-muted/50 transition-colors"
            >
              <div className="p-3 rounded-full bg-purple-100 dark:bg-purple-900">
                <Plus className="h-6 w-6 text-purple-600" />
              </div>
              <div className="text-center">
                <p className="font-medium">Manual Entry</p>
                <p className="text-sm text-muted-foreground">
                  Enter invoice details
                </p>
              </div>
            </button>
          </div>
        ) : (
          <div className="py-4 space-y-4">
            <Button
              variant="ghost"
              size="sm"
              disabled={ocrExtracting || ediImporting}
              onClick={() => {
                setImportMethod(null)
                resetForm()
              }}
            >
              Back to options
            </Button>

            {importMethod === "ocr" && (
              <div className="space-y-4">
                <input
                  ref={ocrInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleOcrFile(file)
                    e.target.value = ""
                  }}
                />
                <button
                  onClick={() => ocrInputRef.current?.click()}
                  disabled={ocrExtracting}
                  className="flex w-full flex-col items-center gap-3 rounded-lg border-2 border-dashed p-10 hover:border-primary hover:bg-muted/50 transition-colors disabled:cursor-wait disabled:opacity-70"
                >
                  {ocrExtracting ? (
                    <>
                      <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
                      <div className="text-center">
                        <p className="font-medium">Extracting invoice…</p>
                        <p className="text-sm text-muted-foreground">
                          Claude is reading the PDF — this takes 10-30 seconds
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <Upload className="h-8 w-8 text-muted-foreground" />
                      <div className="text-center">
                        <p className="font-medium">Upload a PDF invoice</p>
                        <p className="text-sm text-muted-foreground">
                          PDF only, up to 25MB. Extracted fields are prefilled
                          into the entry form for review before import.
                        </p>
                      </div>
                    </>
                  )}
                </button>
              </div>
            )}

            {importMethod === "edi" && !ediResult && (
              <div className="space-y-4">
                <input
                  ref={ediInputRef}
                  type="file"
                  accept=".edi,.x12,.810,.txt,.dat,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleEdiFile(file)
                    e.target.value = ""
                  }}
                />
                <button
                  onClick={() => ediInputRef.current?.click()}
                  className="flex w-full flex-col items-center gap-3 rounded-lg border-2 border-dashed p-10 hover:border-primary hover:bg-muted/50 transition-colors"
                >
                  <Upload className="h-8 w-8 text-muted-foreground" />
                  <div className="text-center">
                    <p className="font-medium">Upload an X12 EDI 810 file</p>
                    <p className="text-sm text-muted-foreground">
                      .edi, .x12, .810 or .txt — parsed locally, previewed
                      before anything is imported.
                    </p>
                  </div>
                </button>
              </div>
            )}

            {importMethod === "edi" && ediResult && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-sm">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  <span className="font-medium">{ediFileName}</span>
                  <Badge variant="secondary">
                    {ediResult.invoices.length} invoice
                    {ediResult.invoices.length === 1 ? "" : "s"}
                  </Badge>
                </div>

                {ediResult.errors.length > 0 && (
                  <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div className="space-y-1 text-amber-900 dark:text-amber-100">
                      <p className="font-medium">Parsed with warnings</p>
                      <ul className="list-disc pl-4 text-xs">
                        {keyedStrings(ediResult.errors.slice(0, 5)).map(({ key, item: err }) => (
                          <li key={key}>{err}</li>
                        ))}
                        {ediResult.errors.length > 5 && (
                          <li>…and {ediResult.errors.length - 5} more</li>
                        )}
                      </ul>
                    </div>
                  </div>
                )}

                <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-2">
                  {keyedBy(ediResult.invoices, (inv) => inv.invoiceNumber).map(({ key: invKey, item: inv }, i) => {
                    const totals = edi810Totals(inv)
                    const poLookup = inv.poNumber ? ediPoLookup[inv.poNumber] : undefined
                    const poMissing = poLookup?.found === false
                    const poOtherVendor =
                      poLookup?.found === true &&
                      !!ediVendorSel[i] &&
                      poLookup.vendorId !== ediVendorSel[i]
                    const hasCredit = inv.lineItems.some(
                      (li) => li.quantity * li.unitPrice < 0
                    )
                    return (
                      <div key={invKey} className="rounded-lg border p-4 space-y-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-medium">
                            {inv.invoiceNumber}
                          </span>
                          {inv.invoiceDate && (
                            <span className="text-sm text-muted-foreground">
                              {inv.invoiceDate}
                            </span>
                          )}
                          {inv.poNumber && (
                            <Badge variant="outline">PO {inv.poNumber}</Badge>
                          )}
                          {hasCredit && <Badge variant="secondary">Includes credit</Badge>}
                          <span className="ml-auto text-sm text-muted-foreground">
                            {inv.lineItems.length} line
                            {inv.lineItems.length === 1 ? "" : "s"} · $
                            {totals.computedTotal.toFixed(2)}
                          </span>
                        </div>
                        {totals.difference !== null && totals.statedTotal !== null && (
                          <div
                            role="alert"
                            className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
                          >
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                              Total mismatch: the file states $
                              {totals.statedTotal.toFixed(2)} (TDS) but the lines
                              (${totals.lineTotal.toFixed(2)}) plus tax ($
                              {inv.taxAmount.toFixed(2)}) and charges ($
                              {inv.chargeAmount.toFixed(2)}) less allowances ($
                              {inv.allowanceAmount.toFixed(2)}) come to $
                              {totals.computedTotal.toFixed(2)}. The invoice will be
                              flagged for review.
                            </span>
                          </div>
                        )}
                        {poMissing && (
                          <div
                            role="alert"
                            className="space-y-2 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
                          >
                            <div className="flex gap-2">
                              <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                Purchase order {inv.poNumber} was not found for this
                                facility. This invoice will not import until the PO
                                number is corrected or you choose to import it without
                                a PO link.
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Checkbox
                                id={`edi-unlink-po-${invKey}`}
                                checked={ediUnlinkPo[i] === true}
                                onCheckedChange={(checked) =>
                                  setEdiUnlinkPo((prev) => ({ ...prev, [i]: checked === true }))
                                }
                              />
                              <Label htmlFor={`edi-unlink-po-${invKey}`} className="text-xs">
                                Import without a PO link
                              </Label>
                            </div>
                          </div>
                        )}
                        {poOtherVendor && (
                          <div
                            role="alert"
                            className="flex gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
                          >
                            <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                              PO {inv.poNumber} belongs to a different vendor than the
                              one selected. This invoice will be rejected.
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <Label className="text-xs w-16">Vendor</Label>
                          <Select
                            value={ediVendorSel[i] ?? ""}
                            onValueChange={(v) =>
                              setEdiVendorSel((prev) => ({ ...prev, [i]: v }))
                            }
                          >
                            <SelectTrigger className="h-8">
                              <SelectValue
                                placeholder={
                                  inv.vendorName
                                    ? `Match "${inv.vendorName}"…`
                                    : "Select vendor"
                                }
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {vendors.map((v) => (
                                <SelectItem key={v.id} value={v.id}>
                                  {v.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Item/SKU</TableHead>
                              <TableHead>Description</TableHead>
                              <TableHead className="w-16">Qty</TableHead>
                              <TableHead className="w-16">UoM</TableHead>
                              <TableHead className="w-24">Unit Price</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {keyedBy(inv.lineItems, (li) => JSON.stringify(li)).map(({ key: lineKey, item: li }) => (
                              <TableRow key={lineKey}>
                                <TableCell className="font-mono text-sm">
                                  {li.vendorItemNo ?? "-"}
                                </TableCell>
                                <TableCell className="text-sm">
                                  {li.description ?? "-"}
                                </TableCell>
                                <TableCell
                                  className={
                                    li.quantity * li.unitPrice < 0
                                      ? "font-medium text-green-700 dark:text-green-400"
                                      : undefined
                                  }
                                >
                                  {li.quantity}
                                  {li.quantity * li.unitPrice < 0 ? " (credit)" : ""}
                                </TableCell>
                                <TableCell>{li.uom ?? "-"}</TableCell>
                                <TableCell>
                                  ${li.unitPrice.toFixed(2)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {importMethod === "manual" && (
              <div className="space-y-6 max-h-[60vh] overflow-y-auto pr-2">
                <div>
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    Invoice Header
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="invoiceNumber">Invoice Number *</Label>
                      <Input
                        id="invoiceNumber"
                        value={manualInvoice.invoiceNumber}
                        onChange={(e) =>
                          setManualInvoice((prev) => ({
                            ...prev,
                            invoiceNumber: e.target.value,
                          }))
                        }
                        placeholder="INV-XXXXX"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="invoiceDate">Invoice Date *</Label>
                      <Input
                        id="invoiceDate"
                        type="date"
                        value={manualInvoice.invoiceDate}
                        onChange={(e) =>
                          setManualInvoice((prev) => ({
                            ...prev,
                            invoiceDate: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <Building2 className="h-4 w-4" />
                    Vendor Information
                  </h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="vendor">Vendor Name *</Label>
                      <Select
                        value={manualInvoice.vendor}
                        onValueChange={(v) =>
                          setManualInvoice((prev) => ({ ...prev, vendor: v }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select vendor" />
                        </SelectTrigger>
                        <SelectContent>
                          {vendors.map((v) => (
                            <SelectItem key={v.id} value={v.id}>
                              {v.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                <div>
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <Hash className="h-4 w-4" />
                    Reference Numbers
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="poNumber">PO Number</Label>
                      <Input
                        id="poNumber"
                        value={manualInvoice.poNumber}
                        onChange={(e) =>
                          setManualInvoice((prev) => ({
                            ...prev,
                            poNumber: e.target.value,
                          }))
                        }
                        placeholder="PO-2024-XXX"
                      />
                      <p className="text-xs text-muted-foreground">
                        If provided, must match one of this facility&apos;s
                        purchase orders — the invoice is linked to it.
                      </p>
                    </div>
                  </div>
                </div>

                <div>
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <Package className="h-4 w-4" />
                    Line Items
                  </h4>

                  {manualInvoice.lineItems.length > 0 && (
                    <div className="border rounded-lg mb-4">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-12">#</TableHead>
                            <TableHead>Item/SKU</TableHead>
                            <TableHead>Description</TableHead>
                            <TableHead className="w-20">Qty</TableHead>
                            <TableHead className="w-20">UoM</TableHead>
                            <TableHead className="w-24">Unit Price</TableHead>
                            <TableHead className="w-24">Extended</TableHead>
                            <TableHead className="w-12"></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {manualInvoice.lineItems.map((item, idx) => (
                            <TableRow key={item._uid}>
                              <TableCell>{item.lineNumber}</TableCell>
                              <TableCell className="font-mono text-sm">
                                {item.itemNumber}
                              </TableCell>
                              <TableCell className="text-sm">
                                {item.description}
                              </TableCell>
                              <TableCell>{item.quantity}</TableCell>
                              <TableCell>{item.unitOfMeasure || "-"}</TableCell>
                              <TableCell>
                                ${item.unitPrice.toFixed(2)}
                              </TableCell>
                              <TableCell className="font-medium">
                                ${item.extendedPrice.toFixed(2)}
                              </TableCell>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => removeLineItem(idx)}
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

                  <div className="p-3 bg-muted/50 rounded-lg space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Enter item details to add line items
                    </p>
                    <div className="grid grid-cols-7 gap-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Item/SKU</Label>
                        <Input
                          value={currentLineItem.itemNumber}
                          onChange={(e) =>
                            setCurrentLineItem((prev) => ({
                              ...prev,
                              itemNumber: e.target.value,
                            }))
                          }
                          placeholder="SKU-XXX"
                          aria-label="Item number"
                          className="h-8 text-sm"
                        />
                      </div>
                      <div className="col-span-2 space-y-1">
                        <Label className="text-xs">Description</Label>
                        <Input
                          value={currentLineItem.description}
                          onChange={(e) =>
                            setCurrentLineItem((prev) => ({
                              ...prev,
                              description: e.target.value,
                            }))
                          }
                          placeholder="Product description"
                          className="h-8 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Qty</Label>
                        <Input
                          type="number"
                          value={currentLineItem.quantity}
                          onChange={(e) =>
                            setCurrentLineItem((prev) => ({
                              ...prev,
                              quantity: parseInt(e.target.value) || 1,
                            }))
                          }
                          className="h-8 text-sm"
                          aria-label="Quantity"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">UoM</Label>
                        <Select
                          value={currentLineItem.unitOfMeasure}
                          onValueChange={(v) =>
                            setCurrentLineItem((prev) => ({ ...prev, unitOfMeasure: v }))
                          }
                        >
                          <SelectTrigger className="h-8 text-sm" aria-label="Unit of measure">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {UOM_OPTIONS.map((u) => (
                              <SelectItem key={u.value} value={u.value}>
                                {u.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Unit Price</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={currentLineItem.unitPrice || ""}
                          onChange={(e) =>
                            setCurrentLineItem((prev) => ({
                              ...prev,
                              unitPrice: parseFloat(e.target.value) || 0,
                            }))
                          }
                          className="h-8 text-sm"
                          placeholder="0.00"
                          aria-label="Unit price"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">&nbsp;</Label>
                        <Button
                          size="sm"
                          className="h-8 w-full"
                          aria-label="Add line item"
                          onClick={addLineItem}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Enter a credit or return as a negative quantity. The unit of
                    measure is saved with the line and checked against the
                    contract&apos;s unit.
                  </p>
                </div>

                <div>
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <DollarSign className="h-4 w-4" />
                    Invoice Totals
                  </h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-3">
                      <div className="flex justify-between items-center">
                        <Label>Subtotal</Label>
                        <span className="font-mono">
                          $
                          {parseFloat(manualInvoice.subtotal || "0").toFixed(2)}
                        </span>
                      </div>
                      <div className="flex gap-2 items-center">
                        <Label htmlFor="taxAmount" className="w-24">
                          Tax Amount
                        </Label>
                        <Input
                          id="taxAmount"
                          type="number"
                          step="0.01"
                          value={manualInvoice.taxAmount}
                          onChange={(e) => {
                            setManualInvoice((prev) => ({
                              ...prev,
                              taxAmount: e.target.value,
                              totalAmount: computeTotal(
                                prev.subtotal,
                                e.target.value,
                                prev.shippingAmount,
                                prev.discountAmount
                              ),
                            }))
                          }}
                          placeholder="0.00"
                          className="w-28"
                        />
                      </div>
                      <div className="flex gap-2 items-center">
                        <Label htmlFor="shippingAmount" className="w-24">
                          Shipping
                        </Label>
                        <Input
                          id="shippingAmount"
                          type="number"
                          step="0.01"
                          value={manualInvoice.shippingAmount}
                          onChange={(e) => {
                            setManualInvoice((prev) => ({
                              ...prev,
                              shippingAmount: e.target.value,
                              totalAmount: computeTotal(
                                prev.subtotal,
                                prev.taxAmount,
                                e.target.value,
                                prev.discountAmount
                              ),
                            }))
                          }}
                          placeholder="0.00"
                          className="w-28"
                        />
                      </div>
                      <div className="flex gap-2 items-center">
                        <Label htmlFor="discountAmount" className="w-24">
                          Discount
                        </Label>
                        <Input
                          id="discountAmount"
                          type="number"
                          step="0.01"
                          value={manualInvoice.discountAmount}
                          onChange={(e) => {
                            setManualInvoice((prev) => ({
                              ...prev,
                              discountAmount: e.target.value,
                              totalAmount: computeTotal(
                                prev.subtotal,
                                prev.taxAmount,
                                prev.shippingAmount,
                                e.target.value
                              ),
                            }))
                          }}
                          placeholder="0.00"
                          className="w-28"
                        />
                      </div>
                    </div>
                    <div className="space-y-3">
                      <div className="p-4 bg-muted rounded-lg">
                        <div className="flex justify-between items-center text-lg font-semibold">
                          <span>Invoice Total</span>
                          <span className="text-primary">
                            $
                            {parseFloat(
                              manualInvoice.totalAmount || "0"
                            ).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="notes">
                    Notes / Special Instructions
                  </Label>
                  <Input
                    id="notes"
                    value={manualInvoice.notes}
                    onChange={(e) =>
                      setManualInvoice((prev) => ({
                        ...prev,
                        notes: e.target.value,
                      }))
                    }
                    placeholder="Any additional notes or special instructions..."
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)}>
            Cancel
          </Button>
          {importMethod === "manual" && (
            <Button
              onClick={handleProcessImport}
              disabled={importInvoice.isPending || !manualInvoice.invoiceNumber}
            >
              {importInvoice.isPending ? (
                <>
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  Import &amp; Validate
                </>
              )}
            </Button>
          )}
          {importMethod === "edi" && ediResult && (
            <Button onClick={handleEdiImport} disabled={ediImporting}>
              {ediImporting ? (
                <>
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  Import {ediResult.invoices.length} Invoice
                  {ediResult.invoices.length === 1 ? "" : "s"}
                </>
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
