"use client"

import { useQuery } from "@tanstack/react-query"
import { TrendingUp } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { BillingOverview } from "./billing-overview"
import { InvoiceTable } from "./invoice-table"
import { formatCurrency } from "@/lib/formatting"
import {
  getSubscriptions,
  getStripeInvoices,
  getRecurringRevenue,
} from "@/lib/actions/admin/billing"
import { queryKeys } from "@/lib/query-keys"

export function BillingClient() {
  const subs = useQuery({
    queryKey: queryKeys.admin.subscriptions(),
    queryFn: () => getSubscriptions({}),
  })
  const invoices = useQuery({
    queryKey: queryKeys.admin.invoices(),
    queryFn: () => getStripeInvoices({}),
  })
  const revenue = useQuery({
    queryKey: queryKeys.admin.recurringRevenue(),
    queryFn: () => getRecurringRevenue(),
  })

  // Compute invoice breakdown for stat cards
  const invoiceData = invoices.data?.invoices ?? []
  const paidAmount = invoiceData.filter((inv) => inv.status === "paid").reduce((sum, inv) => sum + inv.amount, 0)
  const pendingAmount = invoiceData.filter((inv) => inv.status === "open").reduce((sum, inv) => sum + inv.amount, 0)
  const overdueAmount = invoiceData.filter((inv) => inv.status === "uncollectible" || inv.status === "void").reduce((sum, inv) => sum + inv.amount, 0)

  const formatRevenue = (value: number | undefined) =>
    value === undefined ? "—" : formatCurrency(value)

  return (
    <div className="space-y-6">
      {subs.data ? (
        <BillingOverview
          paidAmount={paidAmount}
          pendingAmount={pendingAmount}
          overdueAmount={overdueAmount}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-4">
          <Skeleton className="h-[80px] rounded-xl" />
          <Skeleton className="h-[80px] rounded-xl" />
          <Skeleton className="h-[80px] rounded-xl" />
          <Skeleton className="h-[80px] rounded-xl" />
        </div>
      )}

      {/* MRR Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" />
            Monthly Recurring Revenue
          </CardTitle>
          <CardDescription>
            Monthly-normalized recurring prices of active Stripe subscriptions
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-6 md:grid-cols-3">
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Current MRR</p>
              <p className="text-3xl font-bold">{formatRevenue(revenue.data?.mrr)}</p>
            </div>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">
                Active Subscriptions
              </p>
              <p className="text-3xl font-bold">
                {revenue.data?.activeSubscriptions ?? "—"}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">
                Avg. Revenue per Account
              </p>
              <p className="text-3xl font-bold">
                {formatRevenue(revenue.data?.avgRevenuePerAccount)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {invoices.data ? (
        <Card>
          <CardHeader>
            <CardTitle>Recent Invoices</CardTitle>
            <CardDescription>View and manage subscription invoices</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <InvoiceTable invoices={invoices.data.invoices} />
          </CardContent>
        </Card>
      ) : (
        <Skeleton className="h-[300px] rounded-xl" />
      )}
    </div>
  )
}
