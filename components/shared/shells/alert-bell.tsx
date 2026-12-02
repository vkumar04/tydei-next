"use client"

import { useEffect, useRef } from "react"
import Link from "next/link"
import { TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useQuery } from "@tanstack/react-query"
import { useSession } from "@/lib/auth"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "sonner"
import type { PortalRole } from "@/lib/types"

interface AlertBellProps {
  portal: PortalRole
  facilityId?: string
  vendorId?: string
  initialCount?: number
}

export function AlertBell({
  portal,
  facilityId,
  vendorId,
  initialCount = 0,
}: AlertBellProps) {
  const portalType = portal === "vendor" ? "vendor" : "facility"
  const entityId = (portal === "vendor" ? vendorId : facilityId) ?? ""
  const scopedToAnEntity = portal !== "admin" && !!entityId
  const { data: session, isPending: sessionPending } = useSession()
  const signedIn = sessionPending || !!session

  const { data: count } = useQuery({
    queryKey: queryKeys.alerts.unreadCount(portalType, entityId),
    queryFn: async (): Promise<number> => {
      const res = await fetch("/api/alerts/unread-count")
      if (!res.ok) throw new Error(`Alert count failed: ${res.status}`)
      const body = (await res.json()) as { count: number }
      return body.count
    },
    refetchInterval: 30_000,
    initialData: initialCount,
    enabled: scopedToAnEntity && signedIn,
  })

  const prevCountRef = useRef(initialCount)

  useEffect(() => {
    const prev = prevCountRef.current
    const current = count ?? 0
    prevCountRef.current = current

    if (current > prev && prev >= 0) {
      const diff = current - prev
      toast.info(
        `${diff} new alert${diff > 1 ? "s" : ""} received`,
        {
          action: {
            label: "View",
            onClick: () => {
              window.location.href =
                portal === "vendor" ? "/vendor/alerts" : "/dashboard/alerts"
            },
          },
        }
      )
    }
  }, [count, portal])

  const displayCount = count ?? 0
  const alertsHref = portal === "vendor" ? "/vendor/alerts" : "/dashboard/alerts"

  return (
    <Link href={alertsHref} aria-label={`${displayCount} alerts`}>
      <Button variant="ghost" size="icon" className="relative h-9 w-9">
        <TriangleAlert className="h-4 w-4" />
        {displayCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] text-destructive-foreground">
            {displayCount}
          </span>
        )}
      </Button>
    </Link>
  )
}

export function AlertBellPlaceholder({ portal }: { portal: PortalRole }) {
  const alertsHref = portal === "vendor" ? "/vendor/alerts" : "/dashboard/alerts"
  return (
    <Link href={alertsHref} aria-label="Alerts">
      <Button variant="ghost" size="icon" className="relative h-9 w-9">
        <TriangleAlert className="h-4 w-4" />
      </Button>
    </Link>
  )
}
