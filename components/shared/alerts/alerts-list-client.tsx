"use client"

// read-only-guard-skip: Resolve, Dismiss and bulk actions render only when useCanMutate() is true, inside AlertsInbox and AlertsRow

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"

import {
  useAlerts,
  useBulkUpdateAlerts,
  useDismissAlert,
  useMarkAllAlertsRead,
  useMarkAlertsUnread,
  useResolveAlert,
} from "@/hooks/use-alerts"
import { ALERT_TYPES, isKnownAlertType } from "@/lib/alerts/alert-types"
import { clampAlertPage } from "@/lib/alerts/alert-list-filters"

import { AlertsHero } from "./alerts-hero"
import { AlertsInbox } from "./alerts-inbox"
import type { AlertRowItem } from "./alerts-row"
import type { SeverityFilterValue, StatusFilterValue } from "./alerts-toolbar"

interface AlertsListClientProps {
  facilityId: string
}

const PAGE_SIZE = 50
const SEARCH_DEBOUNCE_MS = 300

export function AlertsListClient({ facilityId }: AlertsListClientProps) {
  const router = useRouter()
  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>("open")
  const [typeFilter, setTypeFilter] = useState<string>("all")
  const [severityFilter, setSeverityFilter] = useState<SeverityFilterValue>("all")
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
    },
    [],
  )

  const handleSearchChange = (value: string) => {
    setSearchInput(value)
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => {
      setSearch(value.trim())
      setPage(1)
    }, SEARCH_DEBOUNCE_MS)
  }

  const { data, isLoading } = useAlerts(facilityId, {
    statusFilter,
    ...(typeFilter !== "all" && isKnownAlertType(typeFilter)
      ? { alertType: typeFilter }
      : {}),
    ...(severityFilter !== "all" ? { severity: severityFilter } : {}),
    ...(search ? { search } : {}),
    page,
    pageSize: PAGE_SIZE,
  })

  const resolve = useResolveAlert()
  const dismiss = useDismissAlert()
  const bulkUpdate = useBulkUpdateAlerts()
  const markAllRead = useMarkAllAlertsRead()
  const markUnread = useMarkAlertsUnread()

  const alerts = useMemo(
    () => (data?.alerts ?? []) as AlertRowItem[],
    [data?.alerts],
  )

  const total = data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const clampedPage = clampAlertPage(page, total, PAGE_SIZE)
  if (data && clampedPage !== page) {
    setPage(clampedPage)
  }

  const summary = useMemo(() => {
    const counts = data?.counts
    return {
      offContract: counts?.byType?.off_contract ?? 0,
      expiring: counts?.byType?.expiring_contract ?? 0,
      rebates: counts?.byType?.rebate_due ?? 0,
      unread: counts?.unread ?? 0,
      total: counts?.activeTotal ?? 0,
    }
  }, [data?.counts])

  return (
    <div className="flex flex-col gap-6">
      <AlertsHero
        offContractCount={summary.offContract}
        expiringCount={summary.expiring}
        rebatesDueCount={summary.rebates}
        totalUnresolved={summary.total}
        unreadCount={summary.unread}
        onMarkAllRead={() => markAllRead.mutate()}
        isMarkingAllRead={markAllRead.isPending}
      />

      <AlertsInbox
        alerts={alerts}
        total={total}
        isLoading={isLoading}
        statusFilter={statusFilter}
        onStatusChange={(value) => {
          setStatusFilter(value)
          setPage(1)
        }}
        onResolve={(id) => resolve.mutate(id)}
        onDismiss={(id) => dismiss.mutate(id)}
        onBulkResolve={(ids) =>
          bulkUpdate.mutate({ alertIds: ids, action: "resolve" })
        }
        onBulkDismiss={(ids) =>
          bulkUpdate.mutate({ alertIds: ids, action: "dismiss" })
        }
        onBulkMarkRead={(ids) =>
          bulkUpdate.mutate({ alertIds: ids, action: "mark_read" })
        }
        onBulkMarkUnread={(ids) => markUnread.mutate(ids)}
        isBulkPending={bulkUpdate.isPending || dismiss.isPending || markUnread.isPending}
        onNavigate={(id) => router.push(`/dashboard/alerts/${id}`)}
        detailHrefFor={(a) => `/dashboard/alerts/${a.id}`}
        serverFilters={{
          search: searchInput,
          onSearchChange: handleSearchChange,
          typeFilter,
          onTypeChange: (value) => {
            setTypeFilter(value)
            setPage(1)
          },
          severityFilter,
          onSeverityChange: (value) => {
            setSeverityFilter(value)
            setPage(1)
          },
          typeOptions: [...ALERT_TYPES],
          page: clampedPage,
          pageCount,
          onPageChange: setPage,
        }}
      />
    </div>
  )
}
