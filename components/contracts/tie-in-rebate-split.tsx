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

  const { capitalPaydown, cash } = data.rebateCapitalSplit

  return (
    <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span>
        {formatCurrency(capitalPaydown)} applied to capital ·{" "}
        {formatCurrency(cash)} cash rebate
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
              Every rebate collected on a tie-in or capital contract, or on a
              contract linked to one, pays down the equipment balance and
              counts as capital paydown, not cash. This is the same split the
              dashboard and reports use.
            </p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </p>
  )
}
