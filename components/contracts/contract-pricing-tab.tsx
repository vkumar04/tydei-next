"use client"

import { useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Upload, Loader2, Download } from "lucide-react"
import { toast } from "sonner"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import {
  getContractPricing,
  type ContractPricingItem,
} from "@/lib/actions/pricing-files"
import {
  resolvePricingCarveOutSafe,
  type importContractPricingSafe,
} from "@/lib/actions/pricing-files"
import type { CarveOutNeedsConfirmation } from "@/lib/contracts/populate-carveout-terms"
import {
  CarveOutConfirmDialog,
  type CarveOutDecision,
} from "@/components/pricing/carve-out-confirm-dialog"
import {
  parsePricingFile,
  buildPricingItems,
} from "@/lib/utils/parse-pricing-file"
import { postImportJson } from "@/lib/api/post-import"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatCurrency } from "@/lib/formatting"
import { PricingColumnMapper } from "@/components/contracts/pricing-column-mapper"
import { CogCategoryMappingDialog } from "@/components/facility/cog/cog-category-mapping-dialog"
import { PricingCategoryRemapDialog } from "@/components/pricing/pricing-category-remap-dialog"
import { Tags } from "lucide-react"
import { queryKeys } from "@/lib/query-keys"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

interface ContractPricingTabProps {
  contractId: string
  vendorId: string
  facilityId: string
}

export function ContractPricingTab({
  contractId,
  facilityId,
}: ContractPricingTabProps) {
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  const [mapperOpen, setMapperOpen] = useState(false)
  const [rawHeaders, setRawHeaders] = useState<string[]>([])
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([])
  const [autoMapping, setAutoMapping] = useState<Record<string, string>>({})
  const [pendingFileName, setPendingFileName] = useState<string | null>(null)
  const [categoryMapOpen, setCategoryMapOpen] = useState(false)
  const [remapOpen, setRemapOpen] = useState(false)
  const [pendingItems, setPendingItems] = useState<ContractPricingItem[]>([])
  const [detectedCategories, setDetectedCategories] = useState<string[]>([])
  const [carveOutPrompt, setCarveOutPrompt] = useState<CarveOutNeedsConfirmation | null>(null)
  const [importMode, setImportMode] = useState<"replace" | "merge">("replace")

  const pricingQueryKey = queryKeys.contracts.pricing(contractId)
  const { data: pricing, isLoading } = useQuery({
    queryKey: pricingQueryKey,
    queryFn: () => getContractPricing(contractId),
  })

  async function importItems(
    items: ContractPricingItem[],
    categoryRemap?: Record<string, string>,
  ) {
    let result: Awaited<ReturnType<typeof importContractPricingSafe>>
    try {
      result = await postImportJson<Awaited<ReturnType<typeof importContractPricingSafe>>>(
        "/api/import-contract-pricing",
        { contractId, items, categoryRemap, mode: importMode },
      )
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    if (!result.ok) {
      toast.error(`Pricing import failed: ${result.error}`)
      await queryClient.invalidateQueries({ queryKey: pricingQueryKey })
      return
    }
    toast.success(
      importMode === "merge"
        ? `Added or updated ${result.data.imported} pricing records. Other items were kept.`
        : `Replaced the price list with ${result.data.imported} pricing records`,
    )
    warnRecomputeFailures("Pricing import", result.data)
    await queryClient.invalidateQueries({ queryKey: pricingQueryKey })
    if ("carveOutNeedsConfirmation" in result.data && result.data.carveOutNeedsConfirmation) {
      setCarveOutPrompt(result.data.carveOutNeedsConfirmation)
    }
  }

  async function handleCarveOutDecision(decision: CarveOutDecision) {
    const result = await resolvePricingCarveOutSafe({ contractId, decision })
    if (!result.ok) {
      toast.error(`Carve-out update failed: ${result.error}`)
      return
    }
    setCarveOutPrompt(null)
    if (decision === "create") {
      toast.success(
        `Carve-out term created with ${result.data.carveOutLinked.toLocaleString()} items`,
      )
      warnRecomputeFailures("Carve-out term", result.data)
    } else {
      toast.success(
        `Cleared the carve-out rate on ${result.data.ratesCleared.toLocaleString()} items`,
      )
    }
    await queryClient.invalidateQueries({ queryKey: pricingQueryKey })
    await queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all })
  }

  async function importWithRemapStep(items: ContractPricingItem[]) {
    const categories = Array.from(
      new Set(
        items
          .map((i) => i.category?.trim())
          .filter((c): c is string => !!c),
      ),
    )
    if (categories.length === 0) {
      await importItems(items)
      return
    }
    setPendingItems(items)
    setDetectedCategories(categories)
    setRemapOpen(true)
  }

  async function handleRemapApply(categoryRemap: Record<string, string>) {
    setRemapOpen(false)
    setUploading(true)
    try {
      await importItems(pendingItems, categoryRemap)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to import pricing file",
      )
    } finally {
      setUploading(false)
      setPendingItems([])
      setDetectedCategories([])
    }
  }

  async function handleFile(file: File) {
    setUploading(true)
    try {
      const parsed = await parsePricingFile(file)
      if (parsed.needsManualMapping) {
        setRawHeaders(parsed.rawHeaders)
        setRawRows(parsed.rawRows)
        setAutoMapping(parsed.autoMapping)
        setPendingFileName(file.name)
        setMapperOpen(true)
        return
      }
      if (parsed.items.length === 0) {
        toast.error(
          "No valid pricing items found. Check your file has columns like vendor_item_no and contract_price.",
        )
        return
      }
      await importWithRemapStep(parsed.items)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to upload pricing file",
      )
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  async function handleMappingApply(mapping: Record<string, string>) {
    setMapperOpen(false)
    setUploading(true)
    try {
      const dataRows = rawRows.map((row) =>
        rawHeaders.map((h) => row[h] ?? ""),
      )
      const items = buildPricingItems(dataRows, rawHeaders, mapping)
      if (items.length === 0) {
        toast.error("No valid pricing items found with the selected mapping.")
        return
      }
      await importWithRemapStep(items)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to import pricing file",
      )
    } finally {
      setUploading(false)
      setPendingFileName(null)
      setRawHeaders([])
      setRawRows([])
      setAutoMapping({})
    }
  }

  const rows = useMemo(() => pricing ?? [], [pricing])

  const PAGE_SIZE = 50
  const [page, setPage] = useState(1)
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const [pagedRowCount, setPagedRowCount] = useState(rows.length)
  if (pagedRowCount !== rows.length) {
    setPagedRowCount(rows.length)
    setPage(1)
  }
  const safePage = Math.min(page, pageCount)
  const pagedRows = useMemo(
    () => rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [rows, safePage],
  )

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Contract Pricing</CardTitle>
          <CardDescription>
            Pricing items attached to this contract
            {pendingFileName ? ` — mapping ${pendingFileName}` : ""}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setCategoryMapOpen(true)}>
            <Tags className="mr-2 h-4 w-4" />
            Map Categories
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              window.location.href = `/api/contracts/${contractId}/pricing/export`
            }}
            disabled={rows.length === 0}
          >
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Select
            value={importMode}
            onValueChange={(v) => setImportMode(v === "merge" ? "merge" : "replace")}
          >
            <SelectTrigger className="w-[230px]" aria-label="Upload mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="replace">Upload replaces the list</SelectItem>
              <SelectItem value="merge">Upload adds or updates items</SelectItem>
            </SelectContent>
          </Select>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleFile(file)
            }}
          />
          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Upload className="mr-2 h-4 w-4" />
            )}
            Upload Pricing File
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-xs text-muted-foreground" data-testid="pricing-import-mode-note">
          {importMode === "merge"
            ? "Upload mode: add or update. Items in the file are added, or replace the item with the same vendor item number. Items not in the file stay."
            : "Upload mode: replace. The file becomes the whole price list. Items not in the file are removed."}
        </p>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">
            No pricing attached yet. Upload a CSV or Excel file above to get
            started.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor Item No</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">List Price</TableHead>
                <TableHead className="text-right">Contract Price</TableHead>
                <TableHead>UOM</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Carve-Out %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedRows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">
                    {r.vendorItemNo}
                  </TableCell>
                  <TableCell className="max-w-[280px] truncate">
                    {r.description ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.listPrice != null
                      ? formatCurrency(Number(r.listPrice))
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatCurrency(Number(r.unitPrice))}
                  </TableCell>
                  <TableCell>{r.uom}</TableCell>
                  <TableCell>{r.category ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    {r.carveOutPercent != null
                      ? `${(Number(r.carveOutPercent) * 100).toFixed(2)}%`
                      : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {rows.length > PAGE_SIZE ? (
          <div className="mt-4 flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              Showing{" "}
              <span className="font-medium text-foreground">
                {(safePage - 1) * PAGE_SIZE + 1}
                –
                {Math.min(safePage * PAGE_SIZE, rows.length)}
              </span>{" "}
              of{" "}
              <span className="font-medium text-foreground">
                {rows.length.toLocaleString()}
              </span>{" "}
              rows
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                Previous
              </Button>
              <span className="text-muted-foreground">
                Page {safePage} of {pageCount}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={safePage >= pageCount}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>

      <PricingColumnMapper
        open={mapperOpen}
        onOpenChange={(o) => {
          setMapperOpen(o)
          if (!o) {
            setUploading(false)
            setPendingFileName(null)
          }
        }}
        headers={rawHeaders}
        sampleRows={rawRows}
        autoMapping={autoMapping}
        onApply={handleMappingApply}
      />
      <CogCategoryMappingDialog
        facilityId={facilityId}
        open={categoryMapOpen}
        onOpenChange={(o) => {
          setCategoryMapOpen(o)
          if (!o) void queryClient.invalidateQueries({ queryKey: pricingQueryKey })
        }}
      />
      <CarveOutConfirmDialog
        info={carveOutPrompt}
        onDecide={handleCarveOutDecision}
        onDismiss={() => setCarveOutPrompt(null)}
      />
      <PricingCategoryRemapDialog
        open={remapOpen}
        onOpenChange={(o) => {
          setRemapOpen(o)
          if (!o) {
            setUploading(false)
            setPendingItems([])
            setDetectedCategories([])
          }
        }}
        detectedCategories={detectedCategories}
        onApply={handleRemapApply}
      />
    </Card>
  )
}
