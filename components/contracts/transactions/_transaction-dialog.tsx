"use client"

import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { DollarSign } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import {
  type PeriodRow,
  ledgerRowOutstanding,
} from "@/lib/contracts/transactions-display"
import { invalidateContractLedgerQueries } from "@/hooks/contract-ledger-invalidation"
import { presentOutstanding } from "@/lib/contracts/rebate-outstanding"
import type { RebateOverlapResult } from "@/lib/contracts/recompute/rebate-overlap"
import { toast } from "sonner"

export type DialogMode =
  | { kind: "rebate-collected" }
  | { kind: "credit-or-payment" }

export function dialogTitle(mode: DialogMode): string {
  if (mode.kind === "rebate-collected") return "Log Collected Rebate"
  return "Log Credit or Payment"
}

export function dialogDescription(mode: DialogMode): string {
  if (mode.kind === "rebate-collected")
    return "Records a payment received from the vendor. Adds to Rebates Collected only — does NOT add to Rebates Earned."
  return "Records a credit memo or vendor payment against this contract."
}

type TransactionType = "rebate" | "credit" | "payment"
type RebateKind = "earned" | "collected"

export function overlapPrompt(overlap: RebateOverlapResult): string {
  const total = overlap.rows.reduce((sum, r) => sum + r.rebateEarned, 0)
  const start = overlap.rows
    .map((r) => r.payPeriodStart)
    .reduce((a, b) => (a < b ? a : b))
  const end = overlap.rows
    .map((r) => r.payPeriodEnd)
    .reduce((a, b) => (a > b ? a : b))
  return `This period already has an engine accrual of ${formatCurrency(total)} (${formatCalendarDate(start)} – ${formatCalendarDate(end)}). Add as an adjustment?`
}

export function TransactionDialog({
  contractId,
  queryClient,
  mode,
  open,
  onOpenChange,
  earnedRows,
}: {
  contractId: string
  queryClient: ReturnType<typeof useQueryClient>
  mode: DialogMode
  open: boolean
  onOpenChange: (open: boolean) => void
  earnedRows: PeriodRow[]
}) {
  const [cpType, setCpType] = useState<"credit" | "payment">("credit")
  const [amount, setAmount] = useState("")
  const [description, setDescription] = useState("")
  const [date, setDate] = useState("")
  const [quantity, setQuantity] = useState("")
  const [rebateId, setRebateId] = useState<string>("auto")
  const [overlap, setOverlap] = useState<RebateOverlapResult | null>(null)

  function reset() {
    setCpType("credit")
    setAmount("")
    setDescription("")
    setDate("")
    setQuantity("")
    setRebateId("auto")
    setOverlap(null)
  }

  async function handleSubmit(confirmOverlap = false) {
    if (!amount || !description || !date) {
      toast.error("Please fill in all required fields")
      return
    }
    const parsedAmount = parseFloat(amount.replace(/[^0-9.]/g, ""))
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error("Please enter a valid amount")
      return
    }
    let parsedQuantity: number | undefined
    if (mode.kind === "rebate-collected" && quantity.trim() !== "") {
      const q = parseFloat(quantity.replace(/[^0-9.]/g, ""))
      if (isNaN(q) || q <= 0) {
        toast.error("Please enter a valid quantity")
        return
      }
      parsedQuantity = q
    }

    let type: TransactionType
    let rebateKind: RebateKind | undefined
    if (mode.kind === "rebate-collected") {
      type = "rebate"
      rebateKind = "collected"
    } else {
      type = cpType
      rebateKind = undefined
    }

    try {
      const { createContractTransaction } = await import("@/lib/actions/contract-periods")
      const result = await createContractTransaction({
        contractId,
        type,
        amount: parsedAmount,
        description,
        date,
        rebateKind,
        quantity: parsedQuantity,
        rebateId:
          mode.kind === "rebate-collected" && rebateId !== "auto"
            ? rebateId
            : undefined,
        confirmOverlap,
      })
      if (result.kind === "overlap") {
        setOverlap(result)
        return
      }
      toast.success("Transaction recorded")
      void invalidateContractLedgerQueries(queryClient, contractId)
    } catch {
      toast.error("Failed to save transaction")
    }
    reset()
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{dialogTitle(mode)}</DialogTitle>
          <DialogDescription>{dialogDescription(mode)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          {mode.kind === "credit-or-payment" && (
            <div className="space-y-2">
              <Label>Transaction Type</Label>
              <Select
                value={cpType}
                onValueChange={(v) => setCpType(v as "credit" | "payment")}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="credit">Credit</SelectItem>
                  <SelectItem value="payment">Payment</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {mode.kind === "rebate-collected" && (
            <div className="space-y-2">
              <Label htmlFor="txn-period">Earned Period *</Label>
              <Select value={rebateId} onValueChange={setRebateId}>
                <SelectTrigger id="txn-period">
                  <SelectValue placeholder="Pick the period this payment covers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">
                    Auto-match oldest uncollected earned period
                  </SelectItem>
                  {earnedRows.map((r) => {
                    const outstanding = presentOutstanding(ledgerRowOutstanding(r))
                    return (
                      <SelectItem key={r.id} value={r.id}>
                        {formatCalendarDate(r.periodStart)} – {formatCalendarDate(r.periodEnd)}{" "}
                        · earned {formatCurrency(r.rebateEarned)} ·{" "}
                        {outstanding.label.toLowerCase()} {formatCurrency(outstanding.magnitude)}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Picks the earned Rebate row to stamp collected. If no earned
                row matches, the collection is logged as an out-of-band entry.
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="txn-amount">Amount *</Label>
            <div className="relative">
              <DollarSign className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="txn-amount"
                placeholder="0.00"
                className="pl-9"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </div>
          {mode.kind === "rebate-collected" && (
            <div className="space-y-2">
              <Label htmlFor="txn-qty">Quantity</Label>
              <Input
                id="txn-qty"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder="e.g., 120"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Optional. Units or procedures this collection covers (for
                per-unit or per-procedure contract terms).
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="txn-desc">Description *</Label>
            <Input
              id="txn-desc"
              placeholder={
                mode.kind === "rebate-collected"
                  ? "e.g., Q1 2025 rebate check received"
                  : "e.g., Q1 2025 credit memo"
              }
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="txn-date">
              {mode.kind === "rebate-collected" ? "Collection Date *" : "Date *"}
            </Label>
            <Input
              id="txn-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => handleSubmit()}>Record Transaction</Button>
        </DialogFooter>
      </DialogContent>
      <AlertDialog
        open={overlap !== null}
        onOpenChange={(next) => {
          if (!next) setOverlap(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Engine accrual already exists</AlertDialogTitle>
            <AlertDialogDescription>
              {overlap ? overlapPrompt(overlap) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setOverlap(null)
                void handleSubmit(true)
              }}
            >
              Add as adjustment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
