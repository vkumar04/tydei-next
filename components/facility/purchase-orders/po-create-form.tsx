"use client"

// read-only-guard-skip: opened only from the PO list New button (ReadOnlyGuard) and the Edit Draft actions in POTable and PODetail, which render only when useCanMutate() is true

import { clientErrorMessage } from "@/lib/action-result"
import { useState, useMemo, useCallback, useRef, useEffect } from "react"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  useCreatePurchaseOrder,
  useProductSearch,
  useUpdateDraftPurchaseOrder,
} from "@/hooks/use-purchase-orders"
import { searchProducts } from "@/lib/actions/purchase-orders"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { formatCurrency } from "@/lib/formatting"
import { toast } from "sonner"
import type { POLineItemInput } from "@/lib/validators/purchase-orders"
import type { POProductResult } from "@/lib/purchase-orders/product-search"
import {
  resolveExactProductMatch,
  type ExactProductMatch,
} from "@/lib/purchase-orders/exact-match"

import { OrderHeader } from "./form/order-header"
import { PatientBillingInfo } from "./form/patient-billing-info"
import { ProductAddMethods } from "./form/product-add-methods"
import { LineItemsTable } from "./form/line-items-table"
import { OrderTotalAndNotes } from "./form/order-total-and-notes"
import { DialogFooterActions } from "./form/dialog-footer-actions"

interface Vendor {
  id: string
  name: string
}

export interface PODraftLine {
  id: string
  sku: string | null
  inventoryDescription: string
  vendorItemNo: string | null
  manufacturerNo: string | null
  quantity: number
  unitPrice: unknown
  uom: string
  isOffContract: boolean
  contractId: string | null
  contract?: { id: string; name: string } | null
  contractPrice?: number | null
  lotNumber: string | null
  serialNumber: string | null
}

export interface PODraft {
  id: string
  poNumber: string
  vendorId: string
  vendor: { id: string; name: string }
  orderDate: Date | string
  procedureDate: Date | string | null
  patientMrn: string | null
  patientInitials: string | null
  billToAddress: string | null
  paymentTerms: string | null
  departmentCode: string | null
  glCode: string | null
  specialInstructions: string | null
  notes: string | null
  lineItems: PODraftLine[]
}

interface POCreateFormProps {
  facilityId: string
  vendors: Vendor[]
  open: boolean
  onOpenChange: (open: boolean) => void
  draft?: PODraft
}

type AddMethod = "select" | "scan" | "exception"

interface ExceptionProduct {
  sku: string
  name: string
  description: string
  unitPrice: string
  reason: string
}

export interface UILineItem extends POLineItemInput {
  _id: string
  lotNumber: string
  serialNumber: string
  contractName: string | null
  contractPrice: number | null
}

const DEFAULT_BILL_TO = "Accounts Payable - 123 Medical Center Dr, City, ST 12345"
const EMPTY_EXCEPTION: ExceptionProduct = {
  sku: "",
  name: "",
  description: "",
  unitPrice: "",
  reason: "",
}

function todayIso(): string {
  return new Date().toISOString().split("T")[0]
}

function isoDay(value: Date | string | null | undefined): string {
  if (!value) return ""
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().split("T")[0]
}

function lineFromProduct(
  product: POProductResult,
  quantity: number,
  idPrefix: string,
): UILineItem {
  return {
    _id: `${idPrefix}-${Date.now()}-${product.id}`,
    inventoryDescription: product.description,
    vendorItemNo: product.vendorItemNo,
    quantity,
    unitPrice: product.unitPrice,
    uom: product.uom || "EA",
    isOffContract: !product.onContract,
    contractId: product.contractId ?? undefined,
    contractName: product.contractName,
    contractPrice: product.contractPrice,
    lotNumber: "",
    serialNumber: "",
  }
}

function draftLines(draft: PODraft | undefined): UILineItem[] {
  if (!draft) return []
  return draft.lineItems.map((li) => ({
    _id: li.id,
    sku: li.sku ?? undefined,
    inventoryDescription: li.inventoryDescription,
    vendorItemNo: li.vendorItemNo ?? li.sku ?? undefined,
    manufacturerNo: li.manufacturerNo ?? undefined,
    quantity: li.quantity,
    unitPrice: Number(li.unitPrice),
    uom: li.uom,
    isOffContract: li.isOffContract,
    contractId: li.contractId ?? undefined,
    contractName: li.contract?.name ?? null,
    contractPrice: li.contractPrice ?? null,
    lotNumber: li.lotNumber ?? "",
    serialNumber: li.serialNumber ?? "",
  }))
}

export function POCreateDialog({
  facilityId,
  vendors,
  open,
  onOpenChange,
  draft,
}: POCreateFormProps) {
  const create = useCreatePurchaseOrder()
  const updateDraft = useUpdateDraftPurchaseOrder()
  const isEditing = draft !== undefined
  const isPending = create.isPending || updateDraft.isPending

  const [vendorId, setVendorId] = useState(draft?.vendorId ?? "")
  const [orderDate, setOrderDate] = useState(
    () => isoDay(draft?.orderDate) || todayIso(),
  )
  const [procedureDate, setProcedureDate] = useState(() =>
    isoDay(draft?.procedureDate),
  )
  const [patientMRN, setPatientMRN] = useState(draft?.patientMrn ?? "")
  const [patientInitials, setPatientInitials] = useState(
    draft?.patientInitials ?? "",
  )
  const [billToAddress, setBillToAddress] = useState(
    draft ? (draft.billToAddress ?? "") : DEFAULT_BILL_TO,
  )
  const [paymentTerms, setPaymentTerms] = useState(
    draft ? (draft.paymentTerms ?? "") : "NET30",
  )
  const [departmentCode, setDepartmentCode] = useState(
    draft?.departmentCode ?? "",
  )
  const [glCode, setGlCode] = useState(draft?.glCode ?? "")
  const [specialInstructions, setSpecialInstructions] = useState(
    draft?.specialInstructions ?? "",
  )
  const [poNotes, setPONotes] = useState(draft?.notes ?? "")

  const [lineItems, setLineItems] = useState<UILineItem[]>(() =>
    draftLines(draft),
  )
  const [addQuantity, setAddQuantity] = useState(1)
  const [addMethod, setAddMethod] = useState<AddMethod>("select")

  const [searchQuery, setSearchQuery] = useState("")
  const [selectedResult, setSelectedResult] = useState<POProductResult | null>(
    null,
  )
  const [showResults, setShowResults] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchResultsRef = useRef<HTMLDivElement>(null)

  const { data: searchResults, isFetching: isSearching } = useProductSearch(
    facilityId,
    selectedResult ? "" : searchQuery,
    vendorId,
    orderDate,
  )

  const [skuScanInput, setSkuScanInput] = useState("")
  const [isLookingUp, setIsLookingUp] = useState(false)

  const [showExceptionForm, setShowExceptionForm] = useState(false)
  const [exceptionProduct, setExceptionProduct] =
    useState<ExceptionProduct>(EMPTY_EXCEPTION)

  const total = useMemo(
    () => lineItems.reduce((sum, li) => sum + li.quantity * li.unitPrice, 0),
    [lineItems],
  )

  const vendorOptions = useMemo(() => {
    if (!draft || vendors.some((v) => v.id === draft.vendor.id)) return vendors
    return [...vendors, draft.vendor]
  }, [vendors, draft])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        searchResultsRef.current &&
        !searchResultsRef.current.contains(e.target as Node) &&
        searchInputRef.current &&
        !searchInputRef.current.contains(e.target as Node)
      ) {
        setShowResults(false)
      }
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  const resetForm = useCallback(() => {
    setVendorId("")
    setOrderDate(todayIso())
    setProcedureDate("")
    setPatientMRN("")
    setPatientInitials("")
    setBillToAddress(DEFAULT_BILL_TO)
    setPaymentTerms("NET30")
    setDepartmentCode("")
    setGlCode("")
    setSpecialInstructions("")
    setPONotes("")
    setLineItems([])
    setAddQuantity(1)
    setAddMethod("select")
    setSearchQuery("")
    setSelectedResult(null)
    setShowResults(false)
    setSkuScanInput("")
    setIsLookingUp(false)
    setShowExceptionForm(false)
    setExceptionProduct(EMPTY_EXCEPTION)
  }, [])

  const handleVendorChange = useCallback((v: string) => {
    setVendorId(v)
    setLineItems([])
    setSelectedResult(null)
    setSearchQuery("")
  }, [])

  const handleSearchQueryChange = useCallback((query: string) => {
    setSearchQuery(query)
    setSelectedResult(null)
  }, [])

  const handleSelectResult = useCallback((result: POProductResult) => {
    setSelectedResult(result)
    setSearchQuery(`${result.vendorItemNo} - ${result.description}`)
    setShowResults(false)
  }, [])

  const handleClearSelectedResult = useCallback(() => {
    setSelectedResult(null)
    setSearchQuery("")
  }, [])

  const lookupExactProduct = useCallback(
    async (sku: string): Promise<ExactProductMatch<POProductResult>> => {
      const key = normalizeSku(sku)
      if (key.length < 2 || !vendorId) return { kind: "none" }
      const results = await searchProducts({
        facilityId,
        query: sku.trim(),
        vendorId,
        orderDate,
      })
      return resolveExactProductMatch(results, sku)
    },
    [facilityId, vendorId, orderDate],
  )

  const askForContractChoice = useCallback(
    (itemNumber: string, options: readonly POProductResult[]) => {
      setAddMethod("select")
      setSelectedResult(null)
      setSearchQuery(itemNumber)
      setShowResults(true)
      toast.info("Choose a contract", {
        description: `${itemNumber} is priced on ${options.length} contracts (${options
          .map((o) => `${o.contractName ?? "contract"} ${formatCurrency(o.unitPrice, true)}`)
          .join(", ")}). Pick the line to add from the search results.`,
      })
    },
    [],
  )

  const addSelectedProduct = useCallback(() => {
    if (!selectedResult) return
    setLineItems((prev) => [
      ...prev,
      lineFromProduct(selectedResult, addQuantity, "new"),
    ])
    setSearchQuery("")
    setSelectedResult(null)
    setShowResults(false)
    setAddQuantity(1)
    toast.success(
      selectedResult.onContract ? "Contract item added" : "Off-contract item added",
      { description: selectedResult.description },
    )
  }, [selectedResult, addQuantity])

  const handleScanLookup = useCallback(async () => {
    const scanned = skuScanInput.trim()
    if (!scanned) return
    setIsLookingUp(true)
    try {
      const found = await lookupExactProduct(scanned)
      if (found.kind === "choose") {
        askForContractChoice(scanned, found.options)
        setSkuScanInput("")
        return
      }
      if (found.kind === "none") {
        setExceptionProduct({ ...EMPTY_EXCEPTION, sku: scanned })
        setShowExceptionForm(true)
        toast.error("No product found", {
          description: `No contract, catalog or purchase-history match for "${scanned}". Add it as an exception below.`,
        })
        return
      }
      const match = found.product
      setLineItems((prev) => [...prev, lineFromProduct(match, 1, "scan")])
      toast.success(
        match.onContract
          ? "Contract item added from scan"
          : "Off-contract item added from scan",
        { description: match.description },
      )
      setSkuScanInput("")
      setShowExceptionForm(false)
    } catch (err) {
      toast.error("Scan lookup failed", {
        description: clientErrorMessage(err, "Unknown error"),
      })
    } finally {
      setIsLookingUp(false)
    }
  }, [skuScanInput, lookupExactProduct, askForContractChoice])

  const handleSkuScanKeyPress = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault()
        handleScanLookup()
      }
    },
    [handleScanLookup],
  )

  const handleAddException = useCallback(async () => {
    if (!exceptionProduct.name || !exceptionProduct.unitPrice) {
      toast.error("Missing information", { description: "Please enter product name and price" })
      return
    }
    const price = parseFloat(exceptionProduct.unitPrice)
    if (isNaN(price) || price <= 0) {
      toast.error("Invalid price", { description: "Please enter a valid price" })
      return
    }
    const qty = addQuantity || 1
    const sku = exceptionProduct.sku.trim()

    let exactMatch: ExactProductMatch<POProductResult> = { kind: "none" }
    if (sku) {
      try {
        exactMatch = await lookupExactProduct(sku)
      } catch {
        exactMatch = { kind: "none" }
      }
    }
    if (exactMatch.kind === "choose") {
      setShowExceptionForm(false)
      setExceptionProduct(EMPTY_EXCEPTION)
      setSkuScanInput("")
      askForContractChoice(sku, exactMatch.options)
      return
    }
    const contractMatch =
      exactMatch.kind === "one" && exactMatch.product.onContract
        ? exactMatch.product
        : null

    if (contractMatch) {
      setLineItems((prev) => [
        ...prev,
        lineFromProduct(contractMatch, qty, "new"),
      ])
      toast.info("Item is on contract", {
        description: `${contractMatch.vendorItemNo} is priced on ${contractMatch.contractName ?? "a contract"} — added at the contract price instead of as an exception.`,
      })
    } else {
      const base = exceptionProduct.description
        ? `${exceptionProduct.name} - ${exceptionProduct.description}`
        : exceptionProduct.name
      const description = exceptionProduct.reason
        ? `${base} (Reason: ${exceptionProduct.reason})`
        : base
      setLineItems((prev) => [
        ...prev,
        {
          _id: `exc-${Date.now()}`,
          inventoryDescription: description,
          vendorItemNo: sku || undefined,
          quantity: qty,
          unitPrice: price,
          uom: "EA",
          isOffContract: true,
          contractName: null,
          contractPrice: null,
          lotNumber: "",
          serialNumber: "",
        },
      ])
      toast.success("Exception item added", { description: exceptionProduct.name })
    }
    setShowExceptionForm(false)
    setExceptionProduct(EMPTY_EXCEPTION)
    setAddQuantity(1)
    setSkuScanInput("")
    setAddMethod("select")
  }, [exceptionProduct, addQuantity, lookupExactProduct, askForContractChoice])

  const handleCancelException = useCallback(() => {
    setShowExceptionForm(false)
    setExceptionProduct(EMPTY_EXCEPTION)
    setSkuScanInput("")
  }, [])

  const removeLineItem = useCallback((id: string) => {
    setLineItems((prev) => prev.filter((li) => li._id !== id))
  }, [])

  const updateLineItemQuantity = useCallback((id: string, quantity: number) => {
    if (quantity < 1) return
    setLineItems((prev) =>
      prev.map((li) => (li._id === id ? { ...li, quantity } : li)),
    )
  }, [])

  const updateLineItemPrice = useCallback((id: string, price: number) => {
    if (price < 0) return
    setLineItems((prev) =>
      prev.map((li) => (li._id === id ? { ...li, unitPrice: price } : li)),
    )
  }, [])

  const updateLineItemField = useCallback(
    (id: string, field: "lotNumber" | "serialNumber", value: string) => {
      setLineItems((prev) =>
        prev.map((li) => (li._id === id ? { ...li, [field]: value } : li)),
      )
    },
    [],
  )

  const handleSubmit = useCallback(
    async (asDraft: boolean) => {
      if (lineItems.length === 0) {
        toast.error("Please add at least one line item")
        return
      }
      if (!vendorId) {
        toast.error("Please select a vendor")
        return
      }
      const body = {
        orderDate,
        procedureDate: procedureDate || undefined,
        patientMrn: patientMRN.trim() || undefined,
        patientInitials: patientInitials.trim() || undefined,
        billToAddress: billToAddress.trim() || undefined,
        paymentTerms: paymentTerms.trim() || undefined,
        departmentCode: departmentCode.trim() || undefined,
        glCode: glCode.trim() || undefined,
        specialInstructions: specialInstructions.trim() || undefined,
        notes: poNotes.trim() || undefined,
        submit: !asDraft,
        lineItems: lineItems.map(
          ({
            _id,
            contractName: _contractName,
            contractPrice: _contractPrice,
            lotNumber,
            serialNumber,
            ...rest
          }) => ({
            ...rest,
            lotNumber: lotNumber.trim() || undefined,
            serialNumber: serialNumber.trim() || undefined,
          }),
        ),
      }
      if (draft) {
        await updateDraft.mutateAsync({ id: draft.id, input: body })
      } else {
        await create.mutateAsync({ facilityId, vendorId, ...body })
      }
      if (asDraft) {
        toast.success(draft ? "Draft PO updated" : "PO saved as draft")
      } else {
        toast.success("PO submitted", { description: "Sent to vendor" })
      }
      if (!draft) resetForm()
      onOpenChange(false)
    },
    [
      lineItems,
      vendorId,
      facilityId,
      orderDate,
      procedureDate,
      patientMRN,
      patientInitials,
      billToAddress,
      paymentTerms,
      departmentCode,
      glCode,
      specialInstructions,
      poNotes,
      create,
      updateDraft,
      draft,
      resetForm,
      onOpenChange,
    ],
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o && !isEditing) resetForm()
      }}
    >
      <DialogContent className="max-w-5xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {draft ? `Edit Draft ${draft.poNumber}` : "Create Bill Only PO"}
          </DialogTitle>
          <DialogDescription>
            {draft
              ? "Change the header and line items. A draft stays editable until it is submitted."
              : "Create a purchase order for products already used in a procedure"}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-6">
          <OrderHeader
            vendors={vendorOptions}
            vendorId={vendorId}
            vendorLocked={isEditing}
            orderDate={orderDate}
            procedureDate={procedureDate}
            onVendorChange={handleVendorChange}
            onOrderDateChange={setOrderDate}
            onProcedureDateChange={setProcedureDate}
          />

          <PatientBillingInfo
            patientMRN={patientMRN}
            patientInitials={patientInitials}
            billToAddress={billToAddress}
            paymentTerms={paymentTerms}
            departmentCode={departmentCode}
            glCode={glCode}
            onPatientMRNChange={setPatientMRN}
            onPatientInitialsChange={setPatientInitials}
            onBillToAddressChange={setBillToAddress}
            onPaymentTermsChange={setPaymentTerms}
            onDepartmentCodeChange={setDepartmentCode}
            onGlCodeChange={setGlCode}
          />

          <ProductAddMethods
            vendorId={vendorId}
            lineItemCount={lineItems.length}
            addMethod={addMethod}
            onAddMethodChange={setAddMethod}
            searchQuery={searchQuery}
            onSearchQueryChange={handleSearchQueryChange}
            searchResults={searchResults}
            isSearching={isSearching}
            selectedResult={selectedResult}
            showResults={showResults}
            onShowResultsChange={setShowResults}
            onSelectResult={handleSelectResult}
            onClearSelectedResult={handleClearSelectedResult}
            searchInputRef={searchInputRef}
            searchResultsRef={searchResultsRef}
            addQuantity={addQuantity}
            onAddQuantityChange={setAddQuantity}
            onAddSelectedProduct={addSelectedProduct}
            skuScanInput={skuScanInput}
            onSkuScanInputChange={setSkuScanInput}
            isLookingUp={isLookingUp}
            onScanLookup={handleScanLookup}
            onSkuScanKeyPress={handleSkuScanKeyPress}
            showExceptionForm={showExceptionForm}
            onShowExceptionFormChange={setShowExceptionForm}
            exceptionProduct={exceptionProduct}
            onExceptionProductChange={setExceptionProduct}
            onAddException={handleAddException}
            onCancelException={handleCancelException}
          />

          {vendorId && (
            <>
              <LineItemsTable
                lineItems={lineItems}
                onRemoveLineItem={removeLineItem}
                onUpdateQuantity={updateLineItemQuantity}
                onUpdatePrice={updateLineItemPrice}
                onUpdateField={updateLineItemField}
              />

              <OrderTotalAndNotes
                total={total}
                lineItemCount={lineItems.length}
                specialInstructions={specialInstructions}
                poNotes={poNotes}
                onSpecialInstructionsChange={setSpecialInstructions}
                onPONotesChange={setPONotes}
              />
            </>
          )}
        </div>

        <DialogFooterActions
          lineItemCount={lineItems.length}
          isPending={isPending}
          isEditing={isEditing}
          onCancel={() => onOpenChange(false)}
          onSaveDraft={() => handleSubmit(true)}
          onSubmit={() => handleSubmit(false)}
        />
      </DialogContent>
    </Dialog>
  )
}
