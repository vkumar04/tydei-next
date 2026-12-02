"use client"

import { DollarSign, CheckCircle, Receipt, AlertCircle } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { formatCurrency } from "@/lib/formatting"
import type { StripeInvoiceSummary } from "@/lib/billing/stripe-invoices"

export function BillingOverview({ summary }: { summary: StripeInvoiceSummary }) {
  const { paid: paidAmount, pending: pendingAmount, overdue: overdueAmount } = summary

  return (
    <div className="space-y-2">
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                <DollarSign className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{formatCurrency(summary.outstanding)}</p>
                <p className="text-xs text-muted-foreground">Outstanding (pending + overdue)</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-900/30">
                <CheckCircle className="h-5 w-5 text-green-700 dark:text-green-400" />
              </div>
              <div>
                <p className="text-2xl font-bold">{formatCurrency(paidAmount)}</p>
                <p className="text-xs text-muted-foreground">
                  {`Paid, invoices from the last ${summary.paidWindowDays} days`}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-yellow-100 dark:bg-yellow-900/30">
                <Receipt className="h-5 w-5 text-yellow-700 dark:text-yellow-400" />
              </div>
              <div>
                <p className="text-2xl font-bold">{formatCurrency(pendingAmount)}</p>
                <p className="text-xs text-muted-foreground">Pending (open, not yet due)</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-900/30">
                <AlertCircle className="h-5 w-5 text-red-700 dark:text-red-400" />
              </div>
              <div>
                <p className="text-2xl font-bold">{formatCurrency(overdueAmount)}</p>
                <p className="text-xs text-muted-foreground">Overdue (past due or uncollectible)</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      {summary.truncated && (
        <p className="text-xs text-muted-foreground">
          {`More than ${summary.cap.toLocaleString()} invoices matched one of these totals; only the newest ${summary.cap.toLocaleString()} of each are counted.`}
        </p>
      )}
    </div>
  )
}
