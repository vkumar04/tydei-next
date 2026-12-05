"use client"

// read-only-guard-skip: the Approve, Reject and Request Revision buttons sit inside ReadOnlyGuard in PendingReviewDialog

import { placeholderKeys } from "@/lib/utils/keyed-list"
import { useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { PendingReviewDialog } from "./pending-review-dialog"
import {
  useFacilityPendingContracts,
  useApprovePendingContract,
  useRejectPendingContract,
  useRequestRevision,
} from "@/hooks/use-pending-contracts"
import {
  filterAwaitingReview,
  isAwaitingReview,
} from "@/lib/contracts/pending-awaiting-review"
import { formatDate, formatCurrency } from "@/lib/formatting"
import { Eye } from "lucide-react"
import type { PendingContract, Vendor } from "@/lib/generated/prisma/client"

type PendingContractWithVendor = PendingContract & {
  vendor: Pick<Vendor, "id" | "name" | "logoUrl">
}

function reviewedVersion(contract: { submittedAt: Date | string }): string {
  return new Date(contract.submittedAt).toISOString()
}

interface PendingContractsTabProps {
  facilityId: string
  userId: string
}

export function PendingContractsTab({ facilityId, userId }: PendingContractsTabProps) {
  const { data: pending, isLoading } = useFacilityPendingContracts(facilityId)
  const [reviewTarget, setReviewTarget] = useState<PendingContractWithVendor | null>(null)
  const approve = useApprovePendingContract()
  const reject = useRejectPendingContract()
  const revision = useRequestRevision()

  const isSubmitting = approve.isPending || reject.isPending || revision.isPending

  if (isLoading) {
    return (
      <div className="space-y-3">
        {placeholderKeys(3).map((k) => (
          <Skeleton key={k} className="h-20 rounded-xl" />
        ))}
      </div>
    )
  }

  if (!pending?.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No pending contract submissions.</p>
  }

  const awaiting = filterAwaitingReview(pending)
  const reviewed = pending.filter((pc) => !isAwaitingReview(pc))
  const statusBadge = (status: string) => {
    switch (status) {
      case "rejected":
        return <Badge variant="destructive">Rejected</Badge>
      case "revision_requested":
        return <Badge variant="outline">Revision requested</Badge>
      case "approved":
        return <Badge variant="default">Approved</Badge>
      case "withdrawn":
        return <Badge variant="outline">Withdrawn</Badge>
      default:
        return <Badge variant="secondary">{status}</Badge>
    }
  }

  return (
    <>
      <div className="space-y-3">
        {awaiting.length === 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">
            No submissions awaiting review.
          </p>
        )}
        {awaiting.map((pc) => (
          <Card key={pc.id} className="transition-colors hover:bg-muted/50">
            <CardContent className="flex items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{pc.contractName}</span>
                  <Badge variant="secondary">Pending Review</Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {pc.vendor.name} &middot; Submitted {formatDate(pc.submittedAt)}
                  {pc.totalValue ? ` · ${formatCurrency(Number(pc.totalValue))}` : ""}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReviewTarget(pc as PendingContractWithVendor)}
              >
                <Eye className="size-4" /> Review
              </Button>
            </CardContent>
          </Card>
        ))}

        {reviewed.length > 0 && (
          <>
            <h4 className="pt-4 text-sm font-semibold text-muted-foreground">
              Reviewed
            </h4>
            {reviewed.map((pc) => (
              <Card key={pc.id}>
                <CardContent className="flex items-center gap-4 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{pc.contractName}</span>
                      {statusBadge(pc.status)}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {pc.vendor.name} &middot; Submitted{" "}
                      {formatDate(pc.submittedAt)}
                      {pc.reviewedAt
                        ? ` · Reviewed ${formatDate(pc.reviewedAt)}`
                        : ""}
                    </p>
                    {pc.reviewNotes && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Notes: {pc.reviewNotes}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </>
        )}
      </div>

      {reviewTarget && (
        <PendingReviewDialog
          contract={reviewTarget}
          open={!!reviewTarget}
          onOpenChange={(open) => { if (!open) setReviewTarget(null) }}
          onApprove={() => {
            approve.mutate({
              id: reviewTarget.id,
              reviewedBy: userId,
              submittedAt: reviewedVersion(reviewTarget),
            })
            setReviewTarget(null)
          }}
          onReject={(notes) => {
            reject.mutate({
              id: reviewTarget.id,
              reviewedBy: userId,
              notes,
              submittedAt: reviewedVersion(reviewTarget),
            })
            setReviewTarget(null)
          }}
          onRequestRevision={(notes) => {
            revision.mutate({
              id: reviewTarget.id,
              reviewedBy: userId,
              notes,
              submittedAt: reviewedVersion(reviewTarget),
            })
            setReviewTarget(null)
          }}
          isSubmitting={isSubmitting}
        />
      )}
    </>
  )
}
