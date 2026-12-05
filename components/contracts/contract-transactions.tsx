"use client"

import { clientErrorMessage } from "@/lib/action-result"
import type { ContractType } from "@/lib/generated/prisma/client"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  DollarSign,
  TrendingUp,
  CreditCard,
  Calendar,
  HelpCircle,
  ArrowUpRight,
  RefreshCw,
  MoreHorizontal,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatDate, formatCalendarDate } from "@/lib/formatting"
import {
  getContractRebates,
  getContractCreditsAndPayments,
  updateContractTransaction,
  deleteContractTransaction,
  type LedgerCreditPayment,
} from "@/lib/actions/contract-periods"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { presentOutstanding } from "@/lib/contracts/rebate-outstanding"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { recomputeEarnedRebatesFromButton } from "@/lib/actions/contracts/recompute-accrual"
import { mapRebateRowsToLedger } from "@/components/contracts/contract-transactions-display"
import {
  type LedgerCollectionStatus,
  type PeriodRow,
  ledgerCollectionStatus,
  ledgerRowOutstanding,
  rebateCollectedForRow,
  sumLedgerOutstanding,
} from "@/lib/contracts/transactions-display"
import { invalidateContractLedgerQueries } from "@/hooks/contract-ledger-invalidation"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "sonner"
import {
  TransactionDialog,
  type DialogMode,
} from "@/components/contracts/transactions/_transaction-dialog"
import { EditTransactionDialog } from "@/components/contracts/transactions/_edit-transaction-dialog"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { useCanMutate } from "@/components/shared/auth/access-context"
import { isEngineAccrualNotes } from "@/lib/contracts/recompute/auto-accrual-prefixes"

interface ContractTransactionsProps {
  contractId: string
  contractType: ContractType
}

type TransactionType = "rebate" | "credit" | "payment"

const collectionStatusConfig: Record<
  LedgerCollectionStatus,
  { label: string; className: string }
> = {
  collected: {
    label: "Collected",
    className:
      "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800",
  },
  pending: {
    label: "Pending",
    className:
      "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800",
  },
  overdue: {
    label: "Overdue",
    className:
      "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
  },
  adjustment: {
    label: "Adjustment",
    className:
      "bg-slate-100 text-slate-700 dark:bg-slate-900/30 dark:text-slate-300 border-slate-200 dark:border-slate-700",
  },
}

function AddTransactionButtons({
  contractId,
  contractType,
  queryClient,
  earnedRows,
}: {
  contractId: string
  contractType: ContractType
  queryClient: ReturnType<typeof useQueryClient>
  earnedRows: PeriodRow[]
}) {
  const supportsCreditPayment =
    contractType === "capital" ||
    contractType === "service" ||
    contractType === "tie_in"
  const [mode, setMode] = useState<DialogMode | null>(null)

  const recompute = useMutation({
    mutationFn: async () => {
      const outcome = await recomputeEarnedRebatesFromButton(contractId, {
        trigger: "recompute_button",
      })
      if (!outcome.ok) throw new Error(outcome.error)
      const result = outcome.data
      try {
        const { recomputeTieInShortfallLedger } = await import(
          "@/lib/actions/contracts/tie-in-shortfall"
        )
        await recomputeTieInShortfallLedger(contractId)
      } catch (err) {
        console.error("[recompute] recomputeTieInShortfallLedger failed", err)
      }
      return result
    },
    onSuccess: (result) => {
      const earned = result.sumEarned
      toast.success(
        `Regenerated ${result.inserted} auto-accrual ${result.inserted === 1 ? "row" : "rows"} across closed periods — $${earned.toLocaleString(undefined, { maximumFractionDigits: 2 })} earned.`,
      )
      if (result.volumeTermsMissingCpt.length > 0) {
        toast.warning(
          `Skipped volume terms (no CPT codes): ${result.volumeTermsMissingCpt.join(", ")}. Edit the contract and add CPT codes on each term so the engine can count procedure occurrences from Case Costing.`,
          { duration: 10_000 },
        )
      }
      if (result.carveOutTermsMissingPricing.length > 0) {
        toast.warning(
          `Carve-out terms missing per-item rates: ${result.carveOutTermsMissingPricing.join(", ")}. Re-upload the contract's pricing file from Edit Contract → Upload Pricing File — the "Carve out %" column is now auto-detected.`,
          { duration: 12_000 },
        )
      }
      void invalidateContractLedgerQueries(queryClient, contractId)
    },
    onError: (err: unknown) => {
      toast.error(clientErrorMessage(err, "Failed to recompute earned rebates"))
    },
  })

  return (
    <>
      <div className="flex flex-col items-start gap-2">
        <p className="text-xs text-muted-foreground">
          Earned rebates are computed automatically from spend &times; tier
          rate each time a rebate period closes. Compliance rate, market
          share, and annual value also refresh on this click. Use Recompute
          to resync after seed/COG changes outside the normal import path.
        </p>
        <ReadOnlyGuard title="Read-only access can't log transactions">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="gap-2"
              onClick={() => recompute.mutate()}
              disabled={recompute.isPending}
            >
              <RefreshCw
                className={`h-4 w-4 ${recompute.isPending ? "animate-spin" : ""}`}
              />
              {recompute.isPending ? "Recomputing…" : "Recompute Earned Rebates"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="gap-2"
              onClick={() => setMode({ kind: "rebate-collected" })}
            >
              <CreditCard className="h-4 w-4" />
              Log Collected Rebate
            </Button>
            {supportsCreditPayment && (
              <Button
                size="sm"
                variant="outline"
                className="gap-2"
                onClick={() => setMode({ kind: "credit-or-payment" })}
              >
                <DollarSign className="h-4 w-4" />
                Log Credit / Payment
              </Button>
            )}
          </div>
        </ReadOnlyGuard>
      </div>
      {mode !== null && (
        <TransactionDialog
          contractId={contractId}
          queryClient={queryClient}
          mode={mode}
          open={mode !== null}
          onOpenChange={(next) => {
            if (!next) setMode(null)
          }}
          earnedRows={earnedRows}
        />
      )}
    </>
  )
}

function TransactionTable({
  rows,
  filter,
  onAction,
}: {
  rows: PeriodRow[]
  filter: "all" | TransactionType
  onAction: (action: "edit" | "uncollect" | "delete", row: PeriodRow) => void
}) {
  const canMutate = useCanMutate()
  const filtered = filter === "all" || filter === "rebate" ? rows : []

  if (filtered.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm text-muted-foreground">
          No {filter === "all" ? "" : filter} transactions recorded yet.
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            <TableHead>Type</TableHead>
            <TableHead className="text-right">Earned</TableHead>
            <TableHead className="text-right">Collected</TableHead>
            <TableHead className="text-right">Outstanding</TableHead>
            <TableHead className="text-center">Status</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.map((row) => {
            const collectedForDisplay = rebateCollectedForRow(row)
            const outstanding = ledgerRowOutstanding(row)
            const outstandingView = presentOutstanding(outstanding)
            const collection = ledgerCollectionStatus(row)
            const collConfig = collectionStatusConfig[collection]
            return (
              <TableRow key={row.id}>
                <TableCell className="font-medium">
                  <div>
                    {formatCalendarDate(row.periodStart)} &ndash;{" "}
                    {formatCalendarDate(row.periodEnd)}
                  </div>
                  {row.collectionDate && (
                    <div className="text-xs font-normal text-muted-foreground">
                      collected {formatCalendarDate(row.collectionDate)}
                    </div>
                  )}
                  {row.createdAt && (
                    <div className="text-xs font-normal text-muted-foreground">
                      logged {formatDate(row.createdAt)}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className="gap-1">
                    <ArrowUpRight className="h-3 w-3 text-emerald-600" />
                    Rebate
                  </Badge>
                </TableCell>
                <TableCell className="text-right text-emerald-600">
                  {formatCurrency(row.rebateEarned)}
                </TableCell>
                <TableCell className="text-right text-blue-600">
                  {formatCurrency(collectedForDisplay)}
                </TableCell>
                <TableCell
                  className={`text-right ${
                    outstanding > 0 ? "text-amber-600" : "text-muted-foreground"
                  }`}
                >
                  {collection === "adjustment" ? (
                    <span className="inline-flex flex-col items-end">
                      <span>{formatCurrency(outstanding)}</span>
                      <span className="text-xs">Adjustment</span>
                    </span>
                  ) : outstandingView.kind === "credit" ? (
                    <span className="inline-flex flex-col items-end">
                      <span>{formatCurrency(outstandingView.magnitude)}</span>
                      <span className="text-xs">{outstandingView.label}</span>
                    </span>
                  ) : (
                    formatCurrency(outstanding)
                  )}
                </TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline" className={collConfig.className}>
                    {collConfig.label}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  {canMutate && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          aria-label="Row actions"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => onAction("edit", row)}>
                          Edit
                        </DropdownMenuItem>
                        {row.collectionDate ? (
                          <DropdownMenuItem
                            onClick={() => onAction("uncollect", row)}
                          >
                            Uncollect
                          </DropdownMenuItem>
                        ) : null}
                        {!isEngineAccrualNotes(row.notes) ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-red-600 dark:text-red-400"
                              onClick={() => onAction("delete", row)}
                            >
                              Delete
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function CreditPaymentTable({
  rows,
  filter,
}: {
  rows: LedgerCreditPayment[]
  filter: "all" | TransactionType
}) {
  const filtered = rows.filter((r) =>
    filter === "all"
      ? true
      : filter === "credit"
        ? r.kind === "credit"
        : filter === "payment"
          ? r.kind === "payment"
          : false,
  )
  if (filtered.length === 0) {
    if (filter === "credit" || filter === "payment") {
      return (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-sm text-muted-foreground">
            No {filter}s recorded yet.
          </p>
        </div>
      )
    }
    return null
  }
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Type</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead>Notes</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="font-medium">
                {formatCalendarDate(r.date)}
              </TableCell>
              <TableCell>
                <Badge variant="outline">
                  {r.kind === "credit" ? "Credit" : "Payment"}
                </Badge>
              </TableCell>
              <TableCell className="text-right tabular-nums text-blue-600 dark:text-blue-400">
                {formatCurrency(r.amount)}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {r.notes ?? "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function ContractTransactions({ contractId, contractType }: ContractTransactionsProps) {
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<"all" | TransactionType>("all")
  const [editRow, setEditRow] = useState<PeriodRow | null>(null)

  const { data: rebatesData, isLoading: rebatesLoading } = useQuery({
    queryKey: queryKeys.contracts.rebates(contractId),
    queryFn: () => getContractRebates(contractId),
    enabled: !!contractId,
  })

  const { data: creditPaymentData } = useQuery({
    queryKey: queryKeys.contracts.creditsPayments(contractId),
    queryFn: () => getContractCreditsAndPayments(contractId),
    enabled: !!contractId,
  })
  const creditPayments = creditPaymentData ?? []
  const creditCount = creditPayments.filter((r) => r.kind === "credit").length
  const paymentCount = creditPayments.filter((r) => r.kind === "payment").length

  function invalidateLedger() {
    void invalidateContractLedgerQueries(queryClient, contractId)
  }

  const uncollect = useMutation({
    mutationFn: async (row: PeriodRow) => {
      await updateContractTransaction({
        id: row.id,
        contractId,
        rebateCollected: 0,
        collectionDate: null,
      })
    },
    onSuccess: () => {
      toast.success("Collection removed")
      invalidateLedger()
    },
    onError: () => toast.error("Failed to remove collection"),
  })

  const del = useMutation({
    mutationFn: async (row: PeriodRow) => {
      await deleteContractTransaction({ id: row.id, contractId })
    },
    onMutate: async (row: PeriodRow) => {
      const queryKey = queryKeys.contracts.rebates(contractId)
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<{ id: string }[]>(queryKey)
      if (previous) {
        queryClient.setQueryData(
          queryKey,
          previous.filter((r) => r.id !== row.id),
        )
      }
      return { previous }
    },
    onError: (
      err: Error,
      _row,
      context: { previous?: { id: string }[] } | undefined,
    ) => {
      if (context?.previous) {
        queryClient.setQueryData(
          queryKeys.contracts.rebates(contractId),
          context.previous,
        )
      }
      toast.error(clientErrorMessage(err, "Failed to delete"))
    },
    onSuccess: () => {
      toast.success("Row deleted")
    },
    onSettled: () => {
      invalidateLedger()
    },
  })

  function handleAction(
    action: "edit" | "uncollect" | "delete",
    row: PeriodRow,
  ) {
    if (action === "uncollect") {
      uncollect.mutate(row)
      return
    }
    if (action === "delete") {
      if (
        typeof window !== "undefined" &&
        !window.confirm(
          `Delete ledger row for ${row.periodStart}–${row.periodEnd}?`,
        )
      ) {
        return
      }
      del.mutate(row)
      return
    }
    if (action === "edit") {
      setEditRow(row)
      return
    }
  }

  if (rebatesLoading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-[200px] w-full" />
      </div>
    )
  }

  const rows: PeriodRow[] = mapRebateRowsToLedger(
    (rebatesData ?? []) as Array<Record<string, unknown>>,
  )

  const totalRebates = sumEarnedRebatesLifetime(
    rows.map((r) => ({
      payPeriodEnd: r.periodEnd,
      rebateEarned: r.rebateEarned,
    })),
  )
  const totalCollected = sumCollectedRebates(
    rows.map((r) => ({
      collectionDate: r.collectionDate ?? null,
      rebateCollected: r.rebateCollected,
    })),
  )
  const totalOutstanding = sumLedgerOutstanding(rows)
  const totalOutstandingView = presentOutstanding(totalOutstanding)
  const totalIsCredit = totalOutstandingView.kind === "credit"

  const earnedRows = rows
    .filter((r) => r.rebateEarned > 0 && !r.collectionDate)
    .slice()
    .sort(
      (a, b) => new Date(a.periodEnd).getTime() - new Date(b.periodEnd).getTime(),
    )

  if (rows.length === 0) {
    return (
      <Card data-testid="contract-transactions-empty" className="bg-muted/40">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Calendar className="h-4 w-4" />
            Transaction Ledger
          </CardTitle>
          <AddTransactionButtons
            contractId={contractId}
            contractType={contractType}
            queryClient={queryClient}
            earnedRows={earnedRows}
          />
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            No rebate transactions yet. Click{" "}
            <strong>Recompute Earned Rebates</strong> above to generate
            rebates from your contract&apos;s terms + COG spend.
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between gap-3 pt-6">
            <div>
              <p className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                Total Rebates (Lifetime)
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex cursor-help items-center">
                        <HelpCircle
                          className="h-3.5 w-3.5 text-muted-foreground"
                          aria-label="Total Rebates (Lifetime) help"
                        />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[320px] p-3 text-xs">
                      <p>
                        Lifetime earned rebates across every closed period on
                        this contract. Compare with the &quot;Rebates Earned
                        (YTD)&quot; stat in the header, which is limited to
                        closed periods in the current calendar year.
                      </p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </p>
              <p className="text-2xl font-bold text-emerald-600">
                {formatCurrency(totalRebates)}
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/30">
              <ArrowUpRight className="h-5 w-5 text-emerald-600" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between gap-3 pt-6">
            <div>
              <p className="text-sm text-muted-foreground">Collected</p>
              <p className="text-2xl font-bold text-blue-600">
                {formatCurrency(totalCollected)}
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-900/30">
              <CreditCard className="h-5 w-5 text-blue-600" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between gap-3 pt-6">
            <div>
              <p
                className="inline-flex items-center gap-1 text-sm text-muted-foreground"
                data-testid="ledger-outstanding-label"
              >
                {totalOutstandingView.label}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex cursor-help items-center">
                        <HelpCircle
                          className="h-3.5 w-3.5 text-muted-foreground"
                          aria-label="Outstanding help"
                        />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[320px] p-3 text-xs">
                      <p>
                        Lifetime earned minus collected. Negative true-up
                        adjustments reduce it, so it can differ from the sum
                        of the positive pending rows.
                      </p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </p>
              <p
                className={`text-2xl font-bold ${totalIsCredit ? "text-foreground" : "text-amber-600"}`}
                data-testid="ledger-outstanding-amount"
              >
                {formatCurrency(totalOutstandingView.magnitude)}
              </p>
            </div>
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-lg ${
                totalIsCredit ? "bg-muted" : "bg-amber-100 dark:bg-amber-900/30"
              }`}
            >
              <DollarSign
                className={`h-5 w-5 ${totalIsCredit ? "text-muted-foreground" : "text-amber-600"}`}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingUp className="h-4 w-4" />
              Contract Transactions
            </CardTitle>
            <CardDescription>
              Rebates, credits, and payments for this contract
            </CardDescription>
          </div>
          <AddTransactionButtons
            contractId={contractId}
            contractType={contractType}
            queryClient={queryClient}
            earnedRows={earnedRows}
          />
        </CardHeader>
        <CardContent>
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as typeof activeTab)}
          >
            <TabsList className="mb-4">
              <TabsTrigger value="all">
                All ({rows.length + creditPayments.length})
              </TabsTrigger>
              <TabsTrigger value="rebate">Rebates ({rows.length})</TabsTrigger>
              <TabsTrigger value="credit">Credits ({creditCount})</TabsTrigger>
              <TabsTrigger value="payment">Payments ({paymentCount})</TabsTrigger>
            </TabsList>

            <TabsContent value={activeTab} className="m-0 space-y-4">
              {(activeTab === "all" || activeTab === "rebate") && (
                <TransactionTable
                  rows={rows}
                  filter="rebate"
                  onAction={handleAction}
                />
              )}
              {activeTab !== "rebate" && (
                <CreditPaymentTable
                  rows={creditPayments}
                  filter={activeTab}
                />
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      <EditTransactionDialog
        contractId={contractId}
        queryClient={queryClient}
        row={editRow}
        open={editRow !== null}
        onOpenChange={(next) => {
          if (!next) setEditRow(null)
        }}
      />
    </div>
  )
}
