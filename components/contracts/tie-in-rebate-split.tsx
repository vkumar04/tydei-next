"use client"

import { useQuery } from "@tanstack/react-query"
import { HelpCircle } from "lucide-react"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatCurrency } from "@/lib/formatting"
import {
  getContractCapitalSchedule,
  type ContractCapitalScheduleResult,
} from "@/lib/actions/contracts/tie-in"
import { queryKeys } from "@/lib/query-keys"

interface TieInRebateSplitProps {
  contractId: string
  rebateEarned?: number
  fetcher?: (contractId: string) => Promise<ContractCapitalScheduleResult>
  scope?: "facility" | "vendor"
}

export function TieInRebateSplit({
  contractId,
  fetcher = getContractCapitalSchedule,
  scope = "facility",
}: TieInRebateSplitProps) {
  const { data } = useQuery({
    queryKey: queryKeys.contracts.capitalSchedule(scope, contractId),
    queryFn: () => fetcher(contractId),
  })

  if (!data || !data.hasSchedule) return null

  const appliedToCapital = data.rebateAppliedToCapital
  const cashRebate = Math.max(
    0,
    appliedToCapital - data.financedPrincipal,
  )

  return (
    <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span>
        {formatCurrency(appliedToCapital)} applied to capital ·{" "}
        {formatCurrency(cashRebate)} cash rebate
      </span>
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Rebate split explanation"
              className="inline-flex items-center text-muted-foreground hover:text-foreground"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">
            <p className="text-xs">
              Tie-in deals retire the capital balance first: 100% of
              collected rebate is applied to capital until the balance is
              fully paid down. Anything earned above that flows through to
              the facility as a cash rebate.
            </p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </p>
  )
}
