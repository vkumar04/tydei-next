"use client"

import { useState } from "react"
import Link from "next/link"
import { CheckCircle, ExternalLink, MailOpen, XCircle } from "lucide-react"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { useCanMutate } from "@/components/shared/auth/access-context"
import type { AlertDestination } from "@/lib/alerts/alert-destination"

interface AlertDetailActionsProps {
  destination: AlertDestination | null
  status: string
  isPending: boolean
  onResolve: () => void
  onDismiss: () => void
  onMarkUnread?: () => void
}

export function AlertDetailActions({
  destination,
  status,
  isPending,
  onResolve,
  onDismiss,
  onMarkUnread,
}: AlertDetailActionsProps) {
  const canMutate = useCanMutate()
  const [confirmDismiss, setConfirmDismiss] = useState(false)
  const isResolved = status === "resolved"
  const isDismissed = status === "dismissed"

  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {destination ? (
          <Button className="w-full" asChild>
            <Link href={destination.href}>
              <ExternalLink className="mr-2 h-4 w-4" />
              {destination.label}
            </Link>
          </Button>
        ) : null}

        {canMutate && !isResolved && !isDismissed ? (
          <Button
            variant="outline"
            className="w-full"
            disabled={isPending}
            onClick={onResolve}
          >
            <CheckCircle className="mr-2 h-4 w-4" />
            Mark as Resolved
          </Button>
        ) : null}

        {canMutate && onMarkUnread && status === "read" ? (
          <Button
            variant="outline"
            className="w-full"
            disabled={isPending}
            onClick={onMarkUnread}
          >
            <MailOpen className="mr-2 h-4 w-4" />
            Mark as Unread
          </Button>
        ) : null}

        {canMutate && !isDismissed ? (
          <Button
            variant="ghost"
            className="w-full"
            disabled={isPending}
            onClick={() => setConfirmDismiss(true)}
          >
            <XCircle className="mr-2 h-4 w-4" />
            Dismiss Alert
          </Button>
        ) : null}
      </CardContent>
      <ConfirmDialog
        open={confirmDismiss}
        onOpenChange={setConfirmDismiss}
        title="Dismiss this alert?"
        description="A dismissed alert leaves the open list and is not raised again while the same condition persists."
        variant="destructive"
        isLoading={isPending}
        onConfirm={() => {
          setConfirmDismiss(false)
          onDismiss()
        }}
      />
    </Card>
  )
}
