"use client"

import { AlertTriangle } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import type { DroppedContract } from "@/lib/actions/rebate-optimizer-engine"
import { projectionFailureNotice } from "@/lib/rebate-optimizer/projection-failures"

export function ProjectionFailuresNotice({
  droppedContracts,
}: {
  droppedContracts: readonly DroppedContract[] | undefined
}) {
  const notice = projectionFailureNotice(droppedContracts)
  if (!notice) return null
  return (
    <Alert variant="destructive" data-testid="optimizer-projection-failures">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{notice.message}</AlertTitle>
      <AlertDescription>{notice.contractNames.join(", ")}</AlertDescription>
    </Alert>
  )
}
