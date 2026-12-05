"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useCallback, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "sonner"
import {
  getVendorFacilities,
  getVendorFacilityProducts,
  searchVendorProducts,
} from "@/lib/actions/vendor-purchase-orders"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { formatCurrency } from "@/lib/formatting"
import {
  resolveExactProductMatch,
  type ExactProductMatch,
} from "@/lib/purchase-orders/exact-match"
import type { POLineItem, POType, VendorProductRow } from "./types"

const EMPTY_EXCEPTION = {
  sku: "",
  name: "",
  description: "",
  lotSn: "",
  unitPrice: "",
  reason: "",
}

function lineFromProduct(product: VendorProductRow): POLineItem {
  return {
    productId: product.id,
    productName: product.description,
    sku: product.vendorItemNo,
    vendorItemNo: product.vendorItemNo,
    lotSn: "",
    quantity: 1,
    unitPrice: product.unitPrice,
    uom: product.uom,
    isException: !product.onContract,
    contractId: product.contractId ?? undefined,
    contractName: product.contractName ?? undefined,
  }
}

export function useNewPOForm(vendorId: string) {
  const [newPOFacility, setNewPOFacility] = useState("")
  const [newPOType, setNewPOType] = useState<POType>("standard")
  const [newPODate, setNewPODate] = useState("")
  const [newPOLineItems, setNewPOLineItems] = useState<POLineItem[]>([])
  const [selectedProductToAdd, setSelectedProductToAdd] = useState("")
  const [productSearch, setProductSearch] = useState("")
  const [addMethod, setAddMethod] = useState<"select" | "scan">("select")
  const [scanInput, setScanInput] = useState("")
  const [showExceptionForm, setShowExceptionForm] = useState(false)
  const [exceptionProduct, setExceptionProduct] = useState(EMPTY_EXCEPTION)

  const { data: facilities = [] } = useQuery({
    queryKey: queryKeys.vendorPurchaseOrders.facilities(vendorId),
    queryFn: () => getVendorFacilities(vendorId),
  })

  const selectedFacilityObj = facilities.find((f) => f.id === newPOFacility)

  const { data: facilityProducts = [] } = useQuery({
    queryKey: queryKeys.vendorPurchaseOrders.facilityProducts(
      vendorId,
      newPOFacility,
      newPODate,
    ),
    queryFn: () =>
      getVendorFacilityProducts({
        vendorId,
        facilityId: newPOFacility,
        orderDate: newPODate || undefined,
      }),
    enabled: !!newPOFacility,
  })

  const trimmedSearch = productSearch.trim()
  const { data: searchResults = [] } = useQuery({
    queryKey: queryKeys.vendorPurchaseOrders.productSearch(
      vendorId,
      newPOFacility,
      newPODate,
      trimmedSearch,
    ),
    queryFn: () =>
      searchVendorProducts({
        vendorId,
        facilityId: newPOFacility || undefined,
        query: trimmedSearch,
        orderDate: newPODate || undefined,
      }),
    enabled: trimmedSearch.length >= 2,
  })

  const searchTerm = productSearch.toLowerCase().trim()

  const filteredFacilityProducts = useMemo(() => {
    if (!newPOFacility) return []
    if (!searchTerm) return facilityProducts
    return facilityProducts.filter(
      (p) =>
        p.description.toLowerCase().includes(searchTerm) ||
        p.vendorItemNo.toLowerCase().includes(searchTerm) ||
        (p.category ?? "").toLowerCase().includes(searchTerm)
    )
  }, [facilityProducts, searchTerm, newPOFacility])

  const filteredCatalogProducts = useMemo(() => {
    if (searchTerm.length < 2) return []
    const listedIds = new Set(facilityProducts.map((p) => p.id))
    return searchResults.filter((p) => !listedIds.has(p.id))
  }, [searchResults, facilityProducts, searchTerm])

  const displayedFacilityProducts = filteredFacilityProducts.slice(0, 50)
  const displayedCatalogProducts = filteredCatalogProducts.slice(
    0,
    Math.max(0, 50 - displayedFacilityProducts.length)
  )

  const newPOTotal = newPOLineItems.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  )

  const handleFacilityChange = useCallback((facilityId: string) => {
    setNewPOFacility(facilityId)
    setNewPOLineItems([])
    setSelectedProductToAdd("")
  }, [])

  const handleAddLineItem = useCallback(() => {
    const product =
      facilityProducts.find((p) => p.id === selectedProductToAdd) ??
      searchResults.find((p) => p.id === selectedProductToAdd)
    if (!product) return

    const productKey = normalizeSku(product.vendorItemNo)
    if (newPOLineItems.some((item) => normalizeSku(item.sku) === productKey)) {
      toast.error("Product already added", { description: "Update the quantity instead" })
      return
    }

    setNewPOLineItems((prev) => [...prev, lineFromProduct(product)])

    if (!product.onContract) {
      toast.info("Off-contract product", {
        description: "This item is not priced on a contract at this facility",
      })
    }

    setSelectedProductToAdd("")
    setProductSearch("")
  }, [selectedProductToAdd, facilityProducts, searchResults, newPOLineItems])

  const lookupExactProduct = useCallback(
    async (itemNumber: string): Promise<ExactProductMatch<VendorProductRow>> => {
      const local = resolveExactProductMatch(
        [...facilityProducts, ...searchResults],
        itemNumber,
      )
      if (local.kind === "choose") return local
      if (normalizeSku(itemNumber).length < 2) return local
      const remote = await searchVendorProducts({
        vendorId,
        facilityId: newPOFacility || undefined,
        query: itemNumber,
        orderDate: newPODate || undefined,
      })
      const merged = resolveExactProductMatch(
        [...facilityProducts, ...searchResults, ...remote],
        itemNumber,
      )
      return merged.kind === "none" ? local : merged
    },
    [facilityProducts, searchResults, vendorId, newPOFacility, newPODate],
  )

  const askForContractChoice = useCallback(
    (itemNumber: string, options: readonly VendorProductRow[]) => {
      setAddMethod("select")
      setSelectedProductToAdd("")
      setProductSearch(itemNumber)
      toast.info("Choose a contract", {
        description: `${itemNumber} is priced on ${options.length} contracts (${options
          .map((o) => `${o.contractName ?? "contract"} ${formatCurrency(o.unitPrice, true)}`)
          .join(", ")}). Pick the line to add from the product list.`,
      })
    },
    [],
  )

  const handleScanProduct = useCallback(async () => {
    const scanned = scanInput.trim()
    if (!scanned) return
    const termKey = normalizeSku(scanned)
    const existing = newPOLineItems.find(
      (item) => normalizeSku(item.sku) === termKey,
    )
    if (existing) {
      setNewPOLineItems((prev) =>
        prev.map((item) =>
          item.productId === existing.productId
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        ),
      )
      toast.success("Quantity updated", {
        description: `${existing.productName} qty: ${existing.quantity + 1}`,
      })
      setScanInput("")
      return
    }

    let found: ExactProductMatch<VendorProductRow>
    try {
      found = await lookupExactProduct(scanned)
    } catch (err) {
      toast.error("Scan lookup failed", {
        description: clientErrorMessage(err, "Unknown error"),
      })
      return
    }

    if (found.kind === "choose") {
      askForContractChoice(scanned, found.options)
      setScanInput("")
      return
    }

    const product = found.kind === "one" ? found.product : undefined
    if (!product) {
      setExceptionProduct({ ...EMPTY_EXCEPTION, sku: scanned })
      setShowExceptionForm(true)
      toast.info("Product not found", {
        description: "You can add this as a product exception",
      })
      return
    }

    setNewPOLineItems((prev) => [...prev, lineFromProduct(product)])
    toast.success(product.onContract ? "Contract product added" : "Off-contract product added", {
      description: product.description,
    })

    setScanInput("")
  }, [scanInput, newPOLineItems, lookupExactProduct, askForContractChoice])

  const handleScanKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault()
      handleScanProduct()
    }
  }

  const handleAddException = async () => {
    if (!exceptionProduct.name || !exceptionProduct.unitPrice) {
      toast.error("Missing information", {
        description: "Please enter product name and price",
      })
      return
    }

    const price = parseFloat(exceptionProduct.unitPrice)
    if (isNaN(price) || price <= 0) {
      toast.error("Invalid price", { description: "Please enter a valid price" })
      return
    }

    const sku = exceptionProduct.sku.trim()
    let exact: ExactProductMatch<VendorProductRow> = { kind: "none" }
    if (sku) {
      try {
        exact = await lookupExactProduct(sku)
      } catch {
        exact = { kind: "none" }
      }
    }
    if (exact.kind === "choose") {
      setShowExceptionForm(false)
      setExceptionProduct(EMPTY_EXCEPTION)
      setScanInput("")
      askForContractChoice(sku, exact.options)
      return
    }
    if (exact.kind === "one" && exact.product.onContract) {
      const contractProduct = exact.product
      const key = normalizeSku(contractProduct.vendorItemNo)
      if (!newPOLineItems.some((item) => normalizeSku(item.sku) === key)) {
        setNewPOLineItems((prev) => [...prev, lineFromProduct(contractProduct)])
      }
      toast.info("Item is on contract", {
        description: `${contractProduct.vendorItemNo} is priced on ${contractProduct.contractName ?? "a contract"}, so it was added at the contract price instead of as an exception.`,
      })
      setShowExceptionForm(false)
      setExceptionProduct(EMPTY_EXCEPTION)
      setScanInput("")
      return
    }
    setNewPOLineItems((prev) => [
      ...prev,
      {
        productId: `exception-${Date.now()}`,
        productName: exceptionProduct.name,
        description: exceptionProduct.description,
        sku,
        vendorItemNo: sku || undefined,
        lotSn: exceptionProduct.lotSn,
        quantity: 1,
        unitPrice: price,
        uom: "EA",
        isException: true,
        exceptionReason: exceptionProduct.reason,
      },
    ])

    toast.success("Exception product added", { description: exceptionProduct.name })
    setShowExceptionForm(false)
    setExceptionProduct(EMPTY_EXCEPTION)
    setScanInput("")
  }

  const handleCancelException = () => {
    setShowExceptionForm(false)
    setExceptionProduct(EMPTY_EXCEPTION)
    setScanInput("")
  }

  const handleCameraScan = () => {
    toast.info("Camera scanning", {
      description: "Camera scan would activate here. For demo, use manual entry.",
    })
    setAddMethod("scan")
  }

  const handleUpdateQuantity = (productId: string, quantity: number) => {
    setNewPOLineItems((prev) =>
      prev.map((item) =>
        item.productId === productId ? { ...item, quantity: Math.max(1, quantity) } : item
      )
    )
  }

  const handleUpdateLotSn = (productId: string, lotSn: string) => {
    setNewPOLineItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, lotSn } : item))
    )
  }

  const handleRemoveLineItem = (productId: string) => {
    setNewPOLineItems((prev) => prev.filter((item) => item.productId !== productId))
  }

  const resetForm = () => {
    setNewPOFacility("")
    setNewPOType("standard")
    setNewPODate("")
    setNewPOLineItems([])
    setScanInput("")
    setProductSearch("")
    setAddMethod("select")
    setShowExceptionForm(false)
    setSelectedProductToAdd("")
    setExceptionProduct(EMPTY_EXCEPTION)
  }

  return {
    newPOFacility,
    setNewPOFacility: handleFacilityChange,
    newPOType,
    setNewPOType,
    newPODate,
    setNewPODate,
    newPOLineItems,
    newPOTotal,
    selectedFacilityObj,
    facilities,
    facilityProducts,
    displayedFacilityProducts,
    displayedCatalogProducts,
    filteredFacilityProductsCount: filteredFacilityProducts.length,
    filteredCatalogProductsCount: filteredCatalogProducts.length,
    searchTerm,
    selectedProductToAdd,
    setSelectedProductToAdd,
    productSearch,
    setProductSearch,
    addMethod,
    setAddMethod,
    scanInput,
    setScanInput,
    showExceptionForm,
    exceptionProduct,
    setExceptionProduct,
    handleAddLineItem,
    handleScanProduct,
    handleScanKeyPress,
    handleAddException,
    handleCancelException,
    handleCameraScan,
    handleUpdateQuantity,
    handleUpdateLotSn,
    handleRemoveLineItem,
    resetForm,
  }
}
