"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState, useMemo } from "react"
import { useSearchParams } from "next/navigation"
import { Plus, Download, ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { hasCogFilters } from "@/lib/contracts/cog-record-filter"
import { useForm } from "react-hook-form"
import { useCOGRecords, useDeleteCOGRecord, useUpdateCOGRecord } from "@/hooks/use-cog"
import { useQuery } from "@tanstack/react-query"
import { COG_RECORDS_PAGE_SIZE, cogQueries } from "@/hooks/cog-queries"
import { VendorFilterCombobox as SharedVendorFilterCombobox } from "@/components/shared/vendor-filter-combobox"
import {
  getCOGColumns,
  MATCH_STATUS_META,
} from "@/components/facility/cog/cog-columns"
import { COGManualEntry } from "@/components/facility/cog/cog-manual-entry"
import { DataTable } from "@/components/shared/tables/data-table"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { FormDialog } from "@/components/shared/forms/form-dialog"
import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { useCanMutate } from "@/components/shared/auth/access-context"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyMedia,
} from "@/components/ui/empty"
import { FileText, AlertTriangle } from "lucide-react"
import type { COGRecord, COGMatchStatus } from "@/lib/generated/prisma/client"

type COGRecordWithVendor = COGRecord & {
  vendor: { id: string; name: string } | null
}

interface COGRecordsTableProps {
  facilityId: string
  dateFrom?: string
  dateTo?: string
  onRerunMatch?: () => void
  isRerunning?: boolean
  totalRecords?: number
}

type MatchFilterValue = COGMatchStatus | "all" | "variance_only"

const MATCH_FILTER_OPTIONS: readonly {
  value: MatchFilterValue
  label: string
}[] = [
  { value: "all", label: "All match statuses" },
  { value: "variance_only", label: "Variance only (off + variance)" },
  { value: "on_contract", label: MATCH_STATUS_META.on_contract.label },
  { value: "off_contract_item", label: MATCH_STATUS_META.off_contract_item.label },
  { value: "price_variance", label: MATCH_STATUS_META.price_variance.label },
  { value: "out_of_scope", label: MATCH_STATUS_META.out_of_scope.label },
  { value: "unknown_vendor", label: MATCH_STATUS_META.unknown_vendor.label },
  { value: "pending", label: MATCH_STATUS_META.pending.label },
] as const

export function COGRecordsTable({
  facilityId,
  dateFrom,
  dateTo,
  onRerunMatch,
  isRerunning,
  totalRecords,
}: COGRecordsTableProps) {
  const searchParams = useSearchParams()
  const urlVendor = searchParams.get("vendorId") ?? ""
  const urlMatchStatus = searchParams.get("matchStatus")
  const urlMatch: MatchFilterValue =
    MATCH_FILTER_OPTIONS.find((o) => o.value === urlMatchStatus)?.value ?? "all"
  const urlFilterKey = `${urlVendor}|${urlMatch}`
  const [vendorFilter, setVendorFilter] = useState<string>(urlVendor)
  const [matchFilter, setMatchFilter] = useState<MatchFilterValue>(urlMatch)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [seededFilterKey, setSeededFilterKey] = useState(urlFilterKey)
  if (seededFilterKey !== urlFilterKey) {
    setSeededFilterKey(urlFilterKey)
    setVendorFilter(urlVendor)
    setMatchFilter(urlMatch)
    setPage(1)
  }
  const pageSize = COG_RECORDS_PAGE_SIZE
  const [manualOpen, setManualOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<COGRecordWithVendor | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string
    desc: string
  } | null>(null)
  const [exporting, setExporting] = useState(false)

  const filters = {
    ...(vendorFilter && vendorFilter !== "all" && { vendorId: vendorFilter }),
    ...(matchFilter !== "all" && { matchStatus: matchFilter }),
    ...(dateFrom && { dateFrom }),
    ...(dateTo && { dateTo }),
    ...(search.trim() && { search: search.trim() }),
    page,
    pageSize,
  }
  const { data, isLoading, refetch } = useCOGRecords(facilityId, filters)
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const { data: vendorData } = useQuery(cogQueries.allVendors())
  const deleteMutation = useDeleteCOGRecord()
  const updateMutation = useUpdateCOGRecord()

  const editForm = useForm({
    defaultValues: {
      inventoryNumber: "",
      inventoryDescription: "",
      unitCost: 0,
      quantity: 1,
      vendorName: "",
      vendorItemNo: "",
      notes: "",
    },
  })

  const canMutate = useCanMutate()
  const columns = useMemo(
    () =>
      getCOGColumns({
        onDelete: (r) =>
          setDeleteTarget({ id: r.id, desc: r.inventoryDescription }),
        onEdit: (r) => {
          setEditTarget(r)
          editForm.reset({
            inventoryNumber: r.inventoryNumber,
            inventoryDescription: r.inventoryDescription,
            unitCost: Number(r.unitCost),
            quantity: (r as COGRecordWithVendor & { quantity?: number }).quantity ?? 1,
            vendorName: r.vendorName ?? "",
            vendorItemNo: r.vendorItemNo ?? "",
            notes: r.notes ?? "",
          })
        },
      }).filter((c) => canMutate || c.id !== "actions"),
    [editForm, canMutate]
  )

  const filteredRecords = data?.records ?? []

  const hasAnyRecords = filteredRecords.length > 0
  const hasFilters = hasCogFilters({
    search,
    vendorId: vendorFilter && vendorFilter !== "all" ? vendorFilter : undefined,
    matchStatus: matchFilter !== "all" ? matchFilter : undefined,
    dateFrom,
    dateTo,
  })

  const handleExport = async () => {
    setExporting(true)
    try {
      const params = new URLSearchParams()
      params.set("facilityId", facilityId)
      if (vendorFilter && vendorFilter !== "all")
        params.set("vendorId", vendorFilter)
      if (dateFrom) params.set("dateFrom", dateFrom)
      if (dateTo) params.set("dateTo", dateTo)
      if (matchFilter !== "all") params.set("matchStatus", matchFilter)
      if (search.trim()) params.set("search", search.trim())

      const res = await fetch(`/api/cog/export?${params.toString()}`, {
        method: "GET",
      })
      if (!res.ok) {
        throw new Error(`Export failed: ${res.status}`)
      }
      const blob = await res.blob()

      const disposition = res.headers.get("Content-Disposition") ?? ""
      const serverName = /filename="([^"]+)"/.exec(disposition)?.[1]
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download =
        serverName ?? `cog-data-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      const exported = Number(res.headers.get("X-Rows-Exported") ?? NaN)
      const matched = Number(res.headers.get("X-Total-Matched") ?? NaN)
      if (Number.isFinite(exported) && Number.isFinite(matched)) {
        toast.success(
          exported < matched
            ? `Exported the ${exported.toLocaleString()} most recent of ${matched.toLocaleString()} matching records — the export caps at 100,000 rows.`
            : `Exported ${exported.toLocaleString()} ${exported === 1 ? "record" : "records"}${hasFilters ? " matching the current filters" : ""}.`,
        )
      } else {
        toast.success("Export downloaded")
      }
    } catch (err) {
      toast.error(clientErrorMessage(err, "Export failed"))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-4">
      {!isLoading && !hasAnyRecords && !hasFilters ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText />
            </EmptyMedia>
            <EmptyTitle>No COG records yet</EmptyTitle>
            <EmptyDescription>
              Upload your first COG file to start matching contract pricing
              and surfacing savings opportunities.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <DataTable
          columns={columns}
          data={filteredRecords}
          isLoading={isLoading}
          pagination={false}
          enableColumnFilters
          filterComponent={
            <>
              <Input
                aria-label="Search COG records"
                placeholder="Search description, vendor item, or inventory #..."
                value={search}
                onChange={(e) => {
                  setPage(1)
                  setSearch(e.target.value)
                }}
                className="w-[320px]"
              />
              <VendorFilterCombobox
                vendors={vendorData ?? []}
                value={vendorFilter}
                onChange={(v) => {
                  setPage(1)
                  setVendorFilter(v)
                }}
              />
              <Select
                value={matchFilter}
                onValueChange={(v) => {
                  setPage(1)
                  setMatchFilter(v as MatchFilterValue)
                }}
              >
                <SelectTrigger className="w-[220px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MATCH_FILTER_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {matchFilter !== "all" && (
                <Badge variant="outline" className="shrink-0">
                  {total.toLocaleString()} filtered
                </Badge>
              )}
              <ReadOnlyGuard title="Read-only access can't add records">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setManualOpen(true)}
                >
                  <Plus className="mr-1 h-4 w-4" /> Add Record
                </Button>
              </ReadOnlyGuard>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExport}
                disabled={exporting}
              >
                {exporting ? (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-1 h-4 w-4" />
                )}
                Export
              </Button>
            </>
          }
        />
      )}

      {!isLoading && hasFilters && filteredRecords.length === 0 && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
          <div className="space-y-1 text-sm text-amber-800 dark:text-amber-200">
            {matchFilter === "on_contract" ? (
              <>
                <p className="font-medium">No COG items are matched to a contract yet.</p>
                <p>
                  Upload pricing files to your active contracts (Pricing
                  tab on each contract detail), then click <b>Run Match
                  Pricing</b> below to run the matcher. Items whose vendor
                  has a contract but whose SKU isn&apos;t on any pricing
                  file will show as <b>Not Priced</b> — that&apos;s the
                  same underlying signal.
                </p>
                {onRerunMatch && (
                  <div className="pt-2">
                    {isRerunning ? (
                      <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>
                          Running matcher
                          {typeof totalRecords === "number" && totalRecords > 0
                            ? ` on ${totalRecords.toLocaleString()} records`
                            : ""}
                          {" "}(this may take a minute)…
                        </span>
                      </div>
                    ) : (
                      <ReadOnlyGuard title="Read-only access can't run matching">
                        <Button
                          size="sm"
                          onClick={onRerunMatch}
                          disabled={isRerunning}
                        >
                          Run Match Pricing
                        </Button>
                      </ReadOnlyGuard>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p>
                No records match the current filters. Adjust your filters
                to see more data.
              </p>
            )}
          </div>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Showing {((page - 1) * pageSize) + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString()} records
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
            >
              <ChevronLeft className="h-4 w-4" /> Previous
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
            >
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <COGManualEntry
        facilityId={facilityId}
        open={manualOpen}
        onOpenChange={setManualOpen}
        onComplete={() => refetch()}
      />

      <FormDialog
        open={!!editTarget}
        onOpenChange={(open) => !open && setEditTarget(null)}
        title="Edit COG Record"
        description="Update the details of this COG record"
        onSubmit={editForm.handleSubmit(async (values) => {
          if (!editTarget) return
          await updateMutation.mutateAsync({
            id: editTarget.id,
            data: values,
          })
          setEditTarget(null)
        })}
        isSubmitting={updateMutation.isPending}
        submitLabel="Save"
      >
        <Field label="Inventory Number">
          <Input {...editForm.register("inventoryNumber")} />
        </Field>
        <Field label="Description">
          <Input {...editForm.register("inventoryDescription")} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Unit Cost">
            <Input type="number" step="0.01" {...editForm.register("unitCost", { valueAsNumber: true })} />
          </Field>
          <Field label="Quantity">
            <Input type="number" {...editForm.register("quantity", { valueAsNumber: true })} />
          </Field>
        </div>
        <Field label="Vendor Name">
          <Input {...editForm.register("vendorName")} />
        </Field>
        <Field label="Vendor Item No">
          <Input {...editForm.register("vendorItemNo")} />
        </Field>
        <Field label="Notes">
          <Textarea rows={3} {...editForm.register("notes")} />
        </Field>
      </FormDialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Record"
        description={`Delete "${deleteTarget?.desc}"? This cannot be undone.`}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteMutation.mutateAsync(deleteTarget.id)
            setDeleteTarget(null)
          }
        }}
        isLoading={deleteMutation.isPending}
        variant="destructive"
      />
    </div>
  )
}


function VendorFilterCombobox({
  vendors,
  value,
  onChange,
}: {
  vendors: Array<{ id: string; name: string }>
  value: string
  onChange: (next: string) => void
}) {
  return (
    <SharedVendorFilterCombobox
      vendors={vendors}
      value={value}
      onChange={onChange}
      placeholder="All vendors"
      width={200}
    />
  )
}
