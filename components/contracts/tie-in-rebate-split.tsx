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
import { VENDOR_CAPITAL_SPLIT_NOTE } from "@/lib/vendor/contract-header-labels"

export function rebateSplitLabel(
  contractType: string,
  split: { capitalPaydown: number; cash: number },
  linkedTieInCount = 0,
): string {
  if (contractType === "capital" && linkedTieInCount > 0) {
    return `${formatCurrency(split.capitalPaydown)} of collected rebates applied to capital, including linked tie-in contracts · ${formatCurrency(split.cash)} cash rebate`
  }
  return `${formatCurrency(split.capitalPaydown)} applied to capital · ${formatCurrency(split.cash)} cash rebate`
}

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

  return (
    <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span>{rebateSplitLabel(data.contractType, data.rebateCapitalSplit, data.linkedTieInCount)}</span>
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
              Tie-in deals retire the capital balance first: 100% of collected
              rebate is applied to capital until the financed balance, less
              payments and credits, is fully paid down. Anything earned above
              that flows through to the facility as a cash rebate. This is the
              same split the dashboard and reports use.
            </p>
            {scope === "vendor" ? (
              <p className="mt-1 text-xs">{VENDOR_CAPITAL_SPLIT_NOTE}</p>
            ) : null}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </p>
  )
}
