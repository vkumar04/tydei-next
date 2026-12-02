"use client"

import { placeholderKeys } from "@/lib/utils/keyed-list"
import { useCallback, useMemo, useRef, useState } from "react"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { PRODUCT_CATEGORIES } from "@/components/vendor/prospective/builder/types"
import { Button } from "@/components/ui/button"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Download, Loader2, Scale, Upload } from "lucide-react"
import { toast } from "sonner"
import { formatCurrency } from "@/lib/formatting"
import { buildReportFilename } from "@/lib/reports/csv-export"
import {
  useImportVendorBenchmarks,
  useVendorBenchmarks,
} from "@/hooks/use-prospective"
import {
  PricingFileDropzone,
  type PricingFileDropzoneHandle,
} from "@/components/shared/uploads/pricing-file-dropzone"
import type { ResolvedMapping } from "@/components/shared/uploads/field-spec"
import type { VendorBenchmarkRow } from "@/lib/actions/prospective"
import {
  mapBenchmarkRows,
  benchmarkCoverageGaps,
  buildBenchmarkTemplateCsv,
  BENCHMARK_UPLOAD_SPECS,
} from "./benchmark-file-reader"

interface Props {
  vendorId: string
}

interface DistributionColumn {
  key: keyof Pick<
    VendorBenchmarkRow,
    | "currentPrice"
    | "annualUnits"
    | "percentile25"
    | "percentile50"
    | "percentile75"
    | "minPrice"
    | "maxPrice"
    | "sampleSize"
  >
  label: string
  format: (value: number) => string
  cellClassName?: string
}

const DISTRIBUTION_COLUMNS: DistributionColumn[] = [
  { key: "currentPrice", label: "Current", format: formatCurrency },
  {
    key: "annualUnits",
    label: "TRL units",
    format: (n) => n.toLocaleString(),
    cellClassName: "text-muted-foreground",
  },
  { key: "percentile25", label: "P25", format: formatCurrency },
  { key: "percentile50", label: "Median", format: formatCurrency },
  { key: "percentile75", label: "P75", format: formatCurrency },
  { key: "minPrice", label: "Min", format: formatCurrency },
  { key: "maxPrice", label: "Max", format: formatCurrency },
  {
    key: "sampleSize",
    label: "Sample",
    format: (n) => n.toLocaleString(),
    cellClassName: "text-muted-foreground",
  },
]

function andList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ""
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
}

export function BenchmarksSection({ vendorId }: Props) {
  const { data: benchmarks, isLoading } = useVendorBenchmarks(vendorId)
  const importMutation = useImportVendorBenchmarks(vendorId)
  const [defaultCategory, setDefaultCategory] = useState("")

  const dropzoneRef = useRef<PricingFileDropzoneHandle>(null)

  const handleImport = useCallback(
    async (
      rows: Record<string, string>[],
      mapping: ResolvedMapping,
      meta: { fileName: string; headers: string[] },
      reportProgress: (done: number, total: number) => void,
    ) => {
      const parsed = mapBenchmarkRows(meta.headers, rows, mapping)
      if (parsed.items.length === 0) {
        toast.error(
          "Benchmark import: no usable rows — every row is missing price data (national avg, percentile, min, max or current price).",
        )
        return
      }
      const fallback = defaultCategory.trim()
      const items = fallback
        ? parsed.items.map((it) =>
            it.category ? it : { ...it, category: fallback },
          )
        : parsed.items
      await importMutation.mutateAsync({
        items,
        onProgress: reportProgress,
      })
    },
    [importMutation, defaultCategory],
  )

  const confirmCopy = useCallback(
    (rows: Record<string, string>[], mapping: ResolvedMapping): string => {
      const headers = Object.keys(rows[0] ?? {})
      const parsed = mapBenchmarkRows(headers, rows, mapping)
      const fallback = defaultCategory.trim()
      const gaps =
        parsed.items.length === 0
          ? []
          : benchmarkCoverageGaps(parsed.coverage).filter(
              (g) => !(g.key === "category" && fallback !== ""),
            )
      return (
        `${parsed.items.length} row${parsed.items.length === 1 ? "" : "s"} parsed, ` +
        `${parsed.withNationalAvg} with a national average price.` +
        (parsed.droppedNoPrice > 0
          ? ` ${parsed.droppedNoPrice} row${parsed.droppedNoPrice === 1 ? " will be" : "s will be"} skipped (no price data).`
          : "") +
        (parsed.outOfRange > 0
          ? ` ${parsed.outOfRange} value${parsed.outOfRange === 1 ? "" : "s"} too large to store will be left blank — check that each column is mapped to the right field.`
          : "") +
        (gaps.length > 0
          ? ` No values found for ${andList(gaps.map((g) => g.label))} — ${
              gaps.length === 1 ? "that column" : "those columns"
            } will be blank on every imported row. Download the template to see every column we read.`
          : "") +
        " Re-importing an item replaces your prior uploaded benchmark for that item."
      )
    },
    [defaultCategory],
  )

  const busy = importMutation.isPending

  const { visibleDistribution, omittedDistribution } = useMemo(() => {
    const rows = benchmarks ?? []
    const visible = DISTRIBUTION_COLUMNS.filter((col) =>
      rows.some((row) => row[col.key] > 0),
    )
    return {
      visibleDistribution: visible,
      omittedDistribution: DISTRIBUTION_COLUMNS.filter(
        (col) => !visible.includes(col),
      ),
    }
  }, [benchmarks])

  const omittedNote = useMemo(() => {
    if (omittedDistribution.length === 0) return null
    const one = omittedDistribution.length === 1
    return (
      `${andList(omittedDistribution.map((col) => col.label))} ` +
      `${one ? "is" : "are"} hidden — no imported benchmark row carries ` +
      `${one ? "it" : "them"}. Add ${one ? "that column" : "those columns"} ` +
      "to your benchmark file (Download template lists every column we read) " +
      `and re-import to show ${one ? "it" : "them"} here.`
    )
  }, [omittedDistribution])

  const downloadTemplate = useCallback(() => {
    const url = URL.createObjectURL(
      new Blob([buildBenchmarkTemplateCsv()], {
        type: "text/csv;charset=utf-8",
      }),
    )
    const a = document.createElement("a")
    a.href = url
    a.download = buildReportFilename("Benchmark Import Template")
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }, [])

  const importControls = (
    <div className="flex flex-col gap-1">
      <Input
        className="h-8 w-[220px]"
        placeholder="Default category (optional)"
        value={defaultCategory}
        onChange={(e) => setDefaultCategory(e.target.value)}
        list="benchmark-default-categories"
      />
      <datalist id="benchmark-default-categories">
        {PRODUCT_CATEGORIES.map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </datalist>
      <span className="text-[11px] text-muted-foreground">
        Applied to imported rows without their own category
      </span>
    </div>
  )

  const templateButton = (
    <Button variant="ghost" size="sm" onClick={downloadTemplate}>
      <Download className="h-4 w-4" />
      Download template
    </Button>
  )

  const importButton = (
    <Button variant="outline" size="sm" disabled={busy}>
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Upload className="h-4 w-4" />
      )}
      Import benchmarks
    </Button>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Scale className="h-5 w-5" />
          Product Pricing Benchmarks
        </CardTitle>
        <CardDescription>
          Your uploaded pricing benchmarks. Rows come only from benchmark files
          you import here (<code>ProductBenchmark</code> rows tagged to this
          vendor) — seeded / national benchmarks are no longer mixed in.
        </CardDescription>
        <CardAction>
          <div className="flex items-start gap-3">
            {importControls}
            {templateButton}
            <ReadOnlyGuard title="Read-only access can't import benchmarks">
              <PricingFileDropzone
                ref={dropzoneRef}
                specs={BENCHMARK_UPLOAD_SPECS}
                surface="vendor-benchmarks"
                accept=".csv,.xlsx,.xls"
                trigger={importButton}
                onImport={handleImport}
                confirmCopy={confirmCopy}
                disabled={busy}
              />
            </ReadOnlyGuard>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2">
            {placeholderKeys(4).map((k) => (
              <Skeleton key={k} className="h-12 rounded-md" />
            ))}
          </div>
        ) : !benchmarks || benchmarks.length === 0 ? (
          <div className="py-12 text-center">
            <Scale className="mx-auto mb-4 h-12 w-12 text-muted-foreground/50" />
            <p className="font-medium text-muted-foreground">
              No benchmark data available
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
              No <code>ProductBenchmark</code> rows are linked to this vendor,
              and no national benchmarks match the item numbers in your COG
              history. Import a CSV or Excel benchmark file to get started.
            </p>
            <div className="mt-4 flex justify-center">
              <ReadOnlyGuard title="Read-only access can't import benchmarks">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => dropzoneRef.current?.openFilePicker()}
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Import benchmarks
                </Button>
              </ReadOnlyGuard>
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">National Avg</TableHead>
                    {visibleDistribution.map((col) => (
                      <TableHead key={col.key} className="text-right">
                        {col.label}
                      </TableHead>
                    ))}
                    <TableHead>Source</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {benchmarks.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <div>
                          <p className="font-medium">{row.productName}</p>
                          <p className="text-xs text-muted-foreground">
                            {row.itemNumber}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{row.category}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {row.nationalAvgPrice > 0
                          ? formatCurrency(row.nationalAvgPrice)
                          : "—"}
                      </TableCell>
                      {visibleDistribution.map((col) => (
                        <TableCell
                          key={col.key}
                          className={`text-right ${col.cellClassName ?? ""}`}
                        >
                          {row[col.key] > 0 ? col.format(row[col.key]) : "—"}
                        </TableCell>
                      ))}
                      <TableCell className="text-xs text-muted-foreground">
                        {row.source}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="mt-4 space-y-1 border-t pt-4 text-sm text-muted-foreground">
              <div className="flex items-center justify-between">
                <span>{benchmarks.length} benchmark rows</span>
              </div>
              {omittedNote ? <p className="text-xs">{omittedNote}</p> : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
