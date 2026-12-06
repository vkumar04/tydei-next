"use client"

// read-only-guard-skip: Resolve, Dismiss and Mark as Unread render only when useCanMutate() is true, inside AlertDetailActions

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { AlertTriangle, ArrowLeft } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useAlert,
  useDismissAlert,
  useMarkAlertRead,
  useMarkAlertsUnread,
  useResolveAlert,
} from "@/hooks/use-alerts"
import { isKnownAlertType } from "@/lib/alerts/alert-types"
import { alertDestination } from "@/lib/alerts/alert-destination"

import { AlertDetailHeader } from "./alert-detail-header"
import { AlertDetailMetadata } from "./alert-detail-metadata"
import { AlertDetailOffContractItems } from "./alert-detail-off-contract-items"
import { AlertDetailTierProgress } from "./alert-detail-tier-progress"
import { AlertDetailActions } from "./alert-detail-actions"

interface AlertDetailClientProps {
  alertId: string
}

export function AlertDetailClient({ alertId }: AlertDetailClientProps) {
  const router = useRouter()
  const { data: alert, isLoading, isError } = useAlert(alertId)

  const resolve = useResolveAlert()
  const dismiss = useDismissAlert()
  const markUnread = useMarkAlertsUnread()

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-48" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-[300px] rounded-xl lg:col-span-2" />
          <Skeleton className="h-[300px] rounded-xl" />
        </div>
      </div>
    )
  }

  if (isError || !alert) {
    return <AlertNotFound />
  }

  const alertType = alert.alertType
  if (!isKnownAlertType(alertType)) {
    return <UnknownAlertType />
  }

  const metadata = (alert.metadata ?? {}) as Record<string, unknown>
  const isPending = resolve.isPending || dismiss.isPending || markUnread.isPending
  const destination = alertDestination({
    alertType,
    actionLink: alert.actionLink,
    contractId: alert.contractId,
    vendorId: alert.vendorId,
    metadata,
  })

  const handleResolve = () => {
    resolve.mutate(alert.id, {
      onSuccess: () => router.push("/dashboard/alerts"),
    })
  }

  const handleDismiss = () => {
    dismiss.mutate(alert.id, {
      onSuccess: () => router.push("/dashboard/alerts"),
    })
  }

  const handleMarkUnread = () => {
    markUnread.mutate([alert.id], {
      onSuccess: () => router.push("/dashboard/alerts"),
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <AlertDetailHeader
        alert={{
          title: alert.title,
          alertType,
          severity: alert.severity,
          status: alert.status,
          createdAt: new Date(alert.createdAt),
        }}
      />

      {alert.description ? (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm">{alert.description}</p>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <AlertDetailMetadata
            alertType={alertType}
            metadata={metadata}
            vendorName={alert.vendor?.name ?? null}
            facilityName={alert.facility?.name ?? null}
            contractName={alert.contract?.name ?? null}
            contractExpirationDate={alert.contract?.expirationDate ?? null}
          />

          {alertType === "off_contract" ? (
            <AlertDetailOffContractItems metadata={metadata} />
          ) : null}

          {alertType === "tier_threshold" ? (
            <AlertDetailTierProgress metadata={metadata} />
          ) : null}
        </div>

        <div className="space-y-6">
          <AlertDetailActions
            destination={destination}
            status={alert.status}
            isPending={isPending}
            onResolve={handleResolve}
            onDismiss={handleDismiss}
            onMarkUnread={handleMarkUnread}
          />
        </div>
      </div>

      <MarkReadOnView
        alertId={alert.id}
        status={alert.status}
        paused={markUnread.isPending || markUnread.isSuccess}
      />
    </div>
  )
}

function MarkReadOnView({
  alertId,
  status,
  paused,
}: {
  alertId: string
  status: string
  paused: boolean
}) {
  const { mutate } = useMarkAlertRead()
  useEffect(() => {
    if (!paused && status === "new_alert") mutate(alertId)
  }, [alertId, status, paused, mutate])
  return null
}

function AlertNotFound() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 text-center">
      <AlertTriangle className="h-12 w-12 text-muted-foreground" />
      <h2 className="text-xl font-semibold">Alert Not Found</h2>
      <p className="text-muted-foreground max-w-md">
        The alert you are looking for does not exist, has been dismissed, or you
        do not have permission to view it.
      </p>
      <Button asChild>
        <Link href="/dashboard/alerts">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Alerts
        </Link>
      </Button>
    </div>
  )
}

function UnknownAlertType() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 text-center">
      <AlertTriangle className="h-12 w-12 text-muted-foreground" />
      <h2 className="text-xl font-semibold">This alert can&apos;t be shown</h2>
      <p className="text-muted-foreground max-w-md">
        Its type isn&apos;t supported by this version of the app. It has been
        left unread.
      </p>
      <Button asChild variant="outline">
        <Link href="/dashboard/alerts">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Alerts
        </Link>
      </Button>
    </div>
  )
}
