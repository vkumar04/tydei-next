"use client"

import { useState, useMemo } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { DataTable } from "@/components/shared/tables/data-table"
import {
  getVendorContractColumns,
  type ContractWithFacility,
} from "./vendor-contract-columns"
import { VendorContractsHero } from "./vendor-contracts-hero"
import {
  VendorContractsControlBar,
  type VendorStatusTab,
} from "./vendor-contracts-control-bar"
import { useVendorContracts } from "@/hooks/use-vendor-contracts"
import {
  useVendorPendingContracts,
  useDeletePendingContract,
} from "@/hooks/use-pending-contracts"
import { resolveLastActionAt } from "./last-action"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import type { ContractStatus } from "@/lib/generated/prisma/client"

interface VendorContractListProps {
  vendorId: string
}

const CONTRACT_LIST_PAGE_SIZE = 200

export function VendorContractList({ vendorId }: VendorContractListProps) {
  const router = useRouter()
  const [statusTab, setStatusTab] = useState<VendorStatusTab>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [facilityFilter, setFacilityFilter] = useState<string>("all")
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string
    name: string
  } | null>(null)
  const deleteMutation = useDeletePendingContract()

  const { data: pendingData, isLoading: pendingLoading } =
    useVendorPendingContracts(vendorId)
  const pendingContracts = useMemo(() => pendingData ?? [], [pendingData])

  const mappedPending = useMemo(
    () =>
      pendingContracts
        .filter((pc) => pc.status !== "approved")
        .map((pc) => ({
          id: pc.id,
          name: pc.contractName,
          contractNumber: null,
          vendorId: pc.vendorId,
          facilityId: pc.facilityId ?? null,
          contractType: pc.contractType,
          status: pc.status as unknown as ContractStatus,
          effectiveDate: pc.effectiveDate ? new Date(pc.effectiveDate) : new Date(),
          expirationDate: pc.expirationDate ? new Date(pc.expirationDate) : new Date(),
          totalValue: pc.totalValue ?? 0,
          annualValue: null,
          description: null,
          createdAt: new Date(pc.submittedAt),
          updatedAt: new Date(pc.submittedAt),
          productCategoryId: null,
          facility: pc.facility
            ? { id: pc.facility.id, name: pc.facility.name }
            : null,
          productCategory: null,
          pendingStatus: pc.status,
          lastActionAt: resolveLastActionAt({
            kind: "pending",
            reviewedAt: pc.reviewedAt,
            submittedAt: pc.submittedAt,
          }),
        })),
    [pendingContracts],
  )

  const { data, isLoading: contractsLoading } = useVendorContracts(vendorId, {
    status:
      statusTab === "all" || statusTab === "submitted" || statusTab === "rejected"
        ? undefined
        : (statusTab as ContractStatus),
    facilityId: facilityFilter,
    pageSize: CONTRACT_LIST_PAGE_SIZE,
  })

  const portfolio = data?.portfolio
  const rawContractRows = useMemo(() => data?.contracts ?? [], [data])

  const rawContracts = useMemo(
    () =>
      rawContractRows.map((c) => ({
        ...c,
        lastActionAt: resolveLastActionAt({
          kind: "contract",
          updatedAt: c.updatedAt,
        }),
      })),
    [rawContractRows],
  )

  const mergedContracts = useMemo(() => {
    const pendingWith = (...statuses: string[]) =>
      mappedPending.filter((pc) => statuses.includes(pc.pendingStatus))
    switch (statusTab) {
      case "all":
        return [...rawContracts, ...mappedPending]
      case "draft":
        return [...rawContracts, ...pendingWith("draft")]
      case "submitted":
        return pendingWith("submitted")
      case "pending":
        return [...rawContracts, ...pendingWith("submitted", "revision_requested")]
      case "rejected":
        return pendingWith("rejected")
      default:
        return rawContracts
    }
  }, [statusTab, rawContracts, mappedPending])

  const contracts = useMemo((): ContractWithFacility[] => {
    const q = searchQuery.trim().toLowerCase()
    const rows = mergedContracts.filter((c) => {
      if (facilityFilter !== "all" && c.facility?.id !== facilityFilter) {
        return false
      }
      if (q.length > 0) {
        const hay = [
          c.name,
          c.contractNumber ?? "",
          c.facility?.name ?? "",
        ]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    return rows as unknown as ContractWithFacility[]
  }, [mergedContracts, facilityFilter, searchQuery])

  const isLoading = contractsLoading || pendingLoading

  const restrictedIds = useMemo(
    () => new Set(rawContractRows.filter((c) => c.financialsRestricted).map((c) => c.id)),
    [rawContractRows],
  )

  const handleView = (id: string) => {
    if (restrictedIds.has(id)) return
    const isPending = mappedPending.some((pc) => pc.id === id)
    if (isPending) {
      router.push(`/vendor/contracts/pending/${id}/edit`)
    } else {
      router.push(`/vendor/contracts/${id}`)
    }
  }

  const columns = getVendorContractColumns(handleView, (row) =>
    setDeleteTarget(row),
  )

  const inFlightPending = useMemo(
    () =>
      mappedPending.filter(
        (pc) =>
          pc.pendingStatus === "draft" ||
          pc.pendingStatus === "submitted" ||
          pc.pendingStatus === "revision_requested",
      ),
    [mappedPending],
  )

  const pendingReviewCount = mappedPending.filter(
    (pc) =>
      pc.pendingStatus === "submitted" ||
      pc.pendingStatus === "revision_requested",
  ).length

  const totalContracts = (portfolio?.contractCount ?? 0) + inFlightPending.length
  const totalValue =
    (portfolio?.totalValue ?? 0) +
    inFlightPending.reduce((sum, pc) => sum + Number(pc.totalValue ?? 0), 0)
  const activeCount = portfolio?.activeCount ?? 0
  const expiringSoon = portfolio?.expiringSoonCount ?? 0

  const facilitiesServed = useMemo(() => {
    const ids = new Set<string>(
      (portfolio?.facilities ?? []).map((f) => f.id),
    )
    for (const pc of inFlightPending) {
      if (pc.facility?.id) ids.add(pc.facility.id)
    }
    return ids.size
  }, [portfolio, inFlightPending])

  const facilityOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const f of portfolio?.facilities ?? []) map.set(f.id, f.name)
    for (const c of mappedPending) {
      if (c.facility?.id) map.set(c.facility.id, c.facility.name)
    }
    return Array.from(map, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )
  }, [portfolio, mappedPending])

  return (
    <div className="space-y-6">
      <VendorContractsHero
        totalContracts={totalContracts}
        activeCount={activeCount}
        facilitiesServed={facilitiesServed}
        totalValue={totalValue}
        pendingReview={pendingReviewCount}
        expiringSoon={expiringSoon}
        isLoading={isLoading}
      />

      <VendorContractsControlBar
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        facilityFilter={facilityFilter}
        onFacilityFilterChange={setFacilityFilter}
        facilities={facilityOptions}
        statusTab={statusTab}
        onStatusTabChange={setStatusTab}
      />

      <Card>
        <CardHeader>
          <CardTitle>Contracts</CardTitle>
          <CardDescription>
            {contracts.length} {contracts.length === 1 ? "row" : "rows"} shown
            {data?.hasMore
              ? ` · only the ${rawContractRows.length} most recently updated of ${data.total} contracts in this view are loaded, so older ones are missing from these rows and from the search above`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={contracts}
            isLoading={isLoading}
            enableColumnFilters
            onRowClick={(row) => handleView(row.id)}
            isRowClickable={(row) => !row.financialsRestricted}
          />
        </CardContent>
      </Card>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this submission?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{deleteTarget?.name}&rdquo; will be permanently removed.
              This cannot be undone. Active contracts are never affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (!deleteTarget) return
                deleteMutation.mutate(deleteTarget.id, {
                  onSuccess: () => setDeleteTarget(null),
                  onError: () => setDeleteTarget(null),
                })
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
