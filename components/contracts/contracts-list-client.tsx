"use client"

import { placeholderKeys } from "@/lib/utils/keyed-list"
import type { RowSelectionState } from "@tanstack/react-table"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams, usePathname } from "next/navigation"
import Link from "next/link"
import {
  ArrowLeftRight,
  FileText,
  Inbox,
  Plus,
} from "lucide-react"
import { toast } from "sonner"
import type { ContractStatus, ContractType } from "@/lib/generated/prisma/client"
import {
  fetchContractsForExport,
  summarizeContractsExport,
  useContracts,
  useContractStats,
  useDeleteContract,
} from "@/hooks/use-contracts"
import { useFacilityPendingContracts } from "@/hooks/use-pending-contracts"
import { filterAwaitingReview } from "@/lib/contracts/pending-awaiting-review"
import { effectiveContractStatus } from "@/lib/contracts/lifecycle-status"
import { getContractColumns } from "@/components/contracts/contract-columns"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { useCanMutate } from "@/components/shared/auth/access-context"
import { DataTable } from "@/components/shared/tables/data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PendingContractsTab } from "@/components/facility/contracts/pending-contracts-tab"
import { CompareModal } from "./compare-modal"
import type { CompareContract } from "./compare-row-builder"
import { buildContractsCSV } from "./contract-export"
import { ContractsHero } from "./contracts-hero"
import { ContractsControlBar } from "./contracts-control-bar"
import { CompareTab } from "./contracts-compare-tab"
import type { FacilityScope } from "@/lib/actions/contracts-auth"
import {
  CONTRACTS_LIST_PAGE_SIZE,
  parseFacilityScope,
} from "@/hooks/contracts-queries"

interface ContractsListClientProps {
  facilityId: string
  userId?: string
}

const SCOPE_LABEL: Record<FacilityScope, string> = {
  this: "This facility",
  all: "All facilities",
  shared: "Shared with this facility",
}

const SEARCH_DEBOUNCE_MS = 250

export function ContractsListClient({
  facilityId,
  userId,
}: ContractsListClientProps) {
  const router = useRouter()
  const canMutate = useCanMutate()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const [activeTab, setActiveTab] = useState("contracts")
  const [searchQuery, setSearchQuery] = useState("")
  const [searchTerm, setSearchTerm] = useState("")
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [statusFilter, setStatusFilter] = useState<ContractStatus | "all">(
    "all",
  )
  const [typeFilter, setTypeFilter] = useState<ContractType | "all">("all")
  const [facilityFilter, setFacilityFilter] = useState<string>("all")

  const scopeParam = searchParams.get("scope")
  const facilityScope = parseFacilityScope(scopeParam)

  const setFacilityScope = useCallback(
    (next: FacilityScope) => {
      const params = new URLSearchParams(searchParams.toString())
      if (next === "this") params.delete("scope")
      else params.set("scope", next)
      const qs = params.toString()
      router.replace(qs ? `${pathname}?${qs}` : pathname)
    },
    [pathname, router, searchParams],
  )

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [contractToDelete, setContractToDelete] = useState<{
    id: string
    name: string
  } | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [isExporting, setIsExporting] = useState(false)

  const handleSearchQueryChange = useCallback((next: string) => {
    setSearchQuery(next)
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    searchDebounceRef.current = setTimeout(() => {
      setSearchTerm(next.trim())
    }, SEARCH_DEBOUNCE_MS)
  }, [])

  const clearSearch = useCallback(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    setSearchQuery("")
    setSearchTerm("")
  }, [])

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    }
  }, [])

  const selectedForCompare = useMemo(
    () => Object.keys(rowSelection).filter((k) => rowSelection[k]),
    [rowSelection],
  )

  const toggleCompareSelection = useCallback((id: string) => {
    setRowSelection((prev) => {
      if (prev[id]) {
        const next = { ...prev }
        delete next[id]
        return next
      }
      if (Object.values(prev).filter(Boolean).length >= 5) return prev
      return { ...prev, [id]: true }
    })
  }, [])

  const filters = useMemo(
    () => ({
      ...(statusFilter !== "all" && { status: statusFilter }),
      ...(typeFilter !== "all" && { type: typeFilter }),
      ...(searchTerm !== "" && { search: searchTerm }),
      facilityScope,
      pageSize: CONTRACTS_LIST_PAGE_SIZE,
    }),
    [statusFilter, typeFilter, searchTerm, facilityScope],
  )

  const { data, isLoading } = useContracts(facilityId, filters)
  const { data: stats, isLoading: isStatsLoading } = useContractStats(
    facilityId,
    facilityScope,
  )
  const deleteMutation = useDeleteContract()

  const { data: pendingSubmissions } = useFacilityPendingContracts(facilityId)
  const awaitingReviewCount = filterAwaitingReview(pendingSubmissions).length

  const allContracts = useMemo(() => data?.contracts ?? [], [data])

  const compareContracts = useMemo<CompareContract[]>(
    () =>
      allContracts
        .filter((c) => selectedForCompare.includes(c.id))
        .map((c) => ({
          id: c.id,
          name: c.name,
          vendorName: c.vendor.name,
          contractType: c.contractType,
          status: effectiveContractStatus(c),
          effectiveDate: new Date(c.effectiveDate),
          expirationDate: new Date(c.expirationDate),
          totalValue: Number(c.totalValue),
          rebateEarned: Number(c.rebateEarned ?? 0),
          spend: Number(c.currentSpend ?? 0),
        })),
    [allContracts, selectedForCompare],
  )

  const columns = useMemo(
    () =>
      getContractColumns(
        {
          onView: (id) => router.push(`/dashboard/contracts/${id}`),
          ...(canMutate && {
            onEdit: (id: string) => router.push(`/dashboard/contracts/${id}/edit`),
            onDelete: (contract: { id: string; name: string }) => {
              setContractToDelete({ id: contract.id, name: contract.name })
              setDeleteDialogOpen(true)
            },
          }),
        },
        { selectable: true },
      ),
    [router, canMutate],
  )

  const facilityOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of allContracts) {
      if (c.facility?.id && c.facility?.name) {
        map.set(c.facility.id, c.facility.name)
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
  }, [allContracts])

  const contracts = useMemo(
    () =>
      facilityFilter === "all"
        ? allContracts
        : allContracts.filter((c) => c.facility?.id === facilityFilter),
    [allContracts, facilityFilter],
  )

  const matchingTotal = data?.total ?? 0
  const loadedCount = allContracts.length
  const shownCount = contracts.length
  const isFacilityNarrowed = facilityFilter !== "all"
  const isTruncated = matchingTotal > loadedCount

  const isEmpty = !isLoading && shownCount === 0
  const hasAnyContracts = !isLoading && loadedCount > 0
  const hasNarrowingFilters =
    statusFilter !== "all" || typeFilter !== "all" || isFacilityNarrowed
  const hasActiveFilters =
    searchQuery.trim() !== "" || hasNarrowingFilters || facilityScope !== "this"

  const handleDeleteContract = async () => {
    if (contractToDelete) {
      await deleteMutation.mutateAsync(contractToDelete.id)
      setDeleteDialogOpen(false)
      setContractToDelete(null)
    }
  }

  const handleDownloadCsv = useCallback(async () => {
    setIsExporting(true)
    try {
      const { rows: fetched, total, capped } = await fetchContractsForExport(
        facilityId,
        filters,
      )
      const narrowed = facilityFilter !== "all"
      const scoped = narrowed
        ? fetched.filter((c) => c.facility?.id === facilityFilter)
        : fetched
      const rows = scoped.map((c) => ({
        name: c.name,
        vendorName: c.vendor.name,
        contractType: c.contractType,
        status: effectiveContractStatus(c),
        effectiveDate: new Date(c.effectiveDate).toISOString().slice(0, 10),
        expirationDate: new Date(c.expirationDate).toISOString().slice(0, 10),
        totalValue: Number(c.totalValue),
        spend: Number(c.currentSpend ?? 0),
        rebateEarned: Number(c.rebateEarned ?? 0),
      }))
      const summary = summarizeContractsExport({
        exportedCount: rows.length,
        fetchedCount: fetched.length,
        total,
        capped,
        narrowed,
        stamp: new Date().toISOString().slice(0, 10),
      })

      if (rows.length === 0) {
        toast.info(summary.message)
        return
      }

      const csv = buildContractsCSV(rows)
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = summary.filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      if (summary.tone === "warning") toast.warning(summary.message)
      else toast.success(summary.message)
    } catch (err) {
      console.error("[contracts-list] CSV export failed", err, { facilityId })
      toast.error("Couldn't build the contracts CSV. Please try again.")
    } finally {
      setIsExporting(false)
    }
  }, [facilityId, facilityFilter, filters])

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Contracts</h1>
        <p className="text-muted-foreground">
          Manage, track, and compare vendor contracts
        </p>
      </div>

      <ContractsHero
        totalContracts={stats?.totalContracts ?? 0}
        activeCount={stats?.activeContracts ?? 0}
        totalValue={Number(stats?.totalValue ?? 0)}
        rebatesYTD={Number(stats?.totalRebates ?? 0)}
        expiringSoon={stats?.expiringSoon ?? 0}
        expiringSoonWindowDays={stats?.expiringSoonWindowDays}
        scopeLabel={SCOPE_LABEL[facilityScope]}
        isLoading={isStatsLoading || !stats}
      />

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="contracts" className="flex items-center gap-2">
            <FileText className="h-4 w-4" />
            All Contracts
          </TabsTrigger>
          <TabsTrigger value="pending" className="flex items-center gap-2">
            <Inbox className="h-4 w-4" />
            Pending Approval
            {awaitingReviewCount > 0 && (
              <Badge
                variant="secondary"
                className="bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
              >
                {awaitingReviewCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="compare" className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4" />
            Compare
          </TabsTrigger>
        </TabsList>

        <TabsContent value="contracts" className="space-y-4">
          <ContractsControlBar
            facilityScope={facilityScope}
            onFacilityScopeChange={setFacilityScope}
            searchQuery={searchQuery}
            onSearchQueryChange={handleSearchQueryChange}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            facilities={facilityOptions}
            facilityFilter={facilityFilter}
            onFacilityFilterChange={setFacilityFilter}
            onDownloadCsv={handleDownloadCsv}
            canDownload={matchingTotal > 0 && !isExporting}
          />

          {isLoading && !hasAnyContracts ? (
            <div className="space-y-3 rounded-lg border bg-card p-6 shadow-xs">
              {placeholderKeys(6).map((k) => (
                <Skeleton key={k} className="h-10 w-full" />
              ))}
            </div>
          ) : isEmpty ? (
            <Card>
              <CardContent className="p-0">
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
                  <FileText className="h-8 w-8 text-muted-foreground/50" />
                  {hasActiveFilters ? (
                    <>
                      <p className="font-medium">
                        No contracts match your filters
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {searchTerm !== "" ? (
                          hasNarrowingFilters ? (
                            <>
                              Nothing in{" "}
                              {SCOPE_LABEL[facilityScope].toLowerCase()} matched
                              &ldquo;{searchTerm}&rdquo; under the current
                              status, type, and facility filters. Try a
                              different term, or clear the other filters.
                            </>
                          ) : (
                            <>
                              Searched all {stats?.totalContracts ?? 0}{" "}
                              contracts in{" "}
                              {SCOPE_LABEL[facilityScope].toLowerCase()} for
                              &ldquo;{searchTerm}&rdquo; — nothing matched. Try
                              a different term or scope.
                            </>
                          )
                        ) : (
                          <>
                            Try adjusting your scope, status, or type filters.
                          </>
                        )}
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          clearSearch()
                          setStatusFilter("all")
                          setTypeFilter("all")
                          setFacilityFilter("all")
                          setFacilityScope("this")
                        }}
                      >
                        Clear all filters
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="font-medium">No contracts yet</p>
                      <p className="text-sm text-muted-foreground">
                        Create your first contract to start tracking rebates
                        and spend.
                      </p>
                      <ReadOnlyGuard title="Read-only access can't create contracts">
                        <Button asChild variant="outline" size="sm">
                          <Link href="/dashboard/contracts/new">
                            <Plus className="mr-2 h-4 w-4" />
                            Create your first contract
                          </Link>
                        </Button>
                      </ReadOnlyGuard>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {selectedForCompare.length >= 2 && (
                <div className="sticky top-0 z-10 flex items-center justify-between rounded-md border bg-card/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-card/80">
                  <p className="text-sm">
                    {selectedForCompare.length} contracts selected
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setRowSelection({})}
                    >
                      Clear
                    </Button>
                    <Button size="sm" onClick={() => setCompareOpen(true)}>
                      Compare ({selectedForCompare.length})
                    </Button>
                  </div>
                </div>
              )}
              <DataTable
                columns={columns}
                data={contracts}
                isLoading={isLoading}
                enableColumnFilters
                onRowClick={(row) =>
                  router.push(`/dashboard/contracts/${row.id}`)
                }
                rowSelection={rowSelection}
                onRowSelectionChange={setRowSelection}
                getRowId={(row) => row.id}
              />
              {isTruncated && (
                <p className="px-1 text-xs text-muted-foreground">
                  {isFacilityNarrowed ? (
                    <>
                      Showing {shownCount} of the {loadedCount} most recently
                      updated contracts loaded ({matchingTotal} match the
                      current filters). The facility dropdown filters this
                      loaded page only — search or filter to reach the rest.
                    </>
                  ) : (
                    <>
                      Showing the {loadedCount} most recently updated of{" "}
                      {matchingTotal} matching contracts. The facility dropdown
                      lists only the facilities on this page — search or filter
                      to reach the rest.
                    </>
                  )}{" "}
                  The portfolio totals above are computed over the whole scope,
                  and the CSV export covers every match, not just this page.
                </p>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="pending" className="space-y-4">
          <PendingContractsTab facilityId={facilityId} userId={userId ?? ""} />
        </TabsContent>

        <TabsContent value="compare" className="space-y-4">
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={selectedForCompare.length < 2}
              onClick={() => setCompareOpen(true)}
            >
              Compare ({selectedForCompare.length})
            </Button>
          </div>
          <CompareTab
            contracts={contracts}
            selected={selectedForCompare}
            onToggle={toggleCompareSelection}
            onClear={() => setRowSelection({})}
          />
        </TabsContent>
      </Tabs>

      <CompareModal
        open={compareOpen}
        onOpenChange={setCompareOpen}
        contracts={compareContracts}
      />

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Contract</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this contract? This action cannot
              be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteContract}
              disabled={deleteMutation.isPending}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
