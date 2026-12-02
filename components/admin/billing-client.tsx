"use client"

import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { TrendingUp } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { BillingOverview } from "./billing-overview"
import { InvoiceTable } from "./invoice-table"
import { formatCurrency } from "@/lib/formatting"
import {
  getStripeInvoicePage,
  getStripeInvoiceSummary,
  getRecurringRevenue,
} from "@/lib/actions/admin/billing"
import { queryKeys } from "@/lib/query-keys"

export function BillingClient() {
  const summary = useQuery({
    queryKey: queryKeys.admin.invoiceSummary(),
    queryFn: () => getStripeInvoiceSummary(),
  })
  const invoicePages = useInfiniteQuery({
    queryKey: queryKeys.admin.invoicePages(),
    queryFn: ({ pageParam }) =>
      getStripeInvoicePage(pageParam ? { startingAfter: pageParam } : {}),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
  const invoiceRows = invoicePages.data?.pages.flatMap((p) => p.invoices)
  const revenue = useQuery({
    queryKey: queryKeys.admin.recurringRevenue(),
    queryFn: () => getRecurringRevenue(),
  })

  const formatRevenue = (value: number | undefined) =>
    value === undefined ? "—" : formatCurrency(value)

  return (
    <div className="space-y-6">
      {summary.data ? (
        <BillingOverview summary={summary.data} />
      ) : (
        <div className="grid gap-4 md:grid-cols-4">
          <Skeleton className="h-[80px] rounded-xl" />
          <Skeleton className="h-[80px] rounded-xl" />
          <Skeleton className="h-[80px] rounded-xl" />
          <Skeleton className="h-[80px] rounded-xl" />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" />
            Monthly Recurring Revenue
          </CardTitle>
          <CardDescription>
            Monthly-normalized flat recurring prices of active and past-due Stripe
            subscriptions in USD, after recurring discounts. Trialing subscriptions
            are excluded.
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
                Billable USD Subscriptions
              </p>
              <p className="text-3xl font-bold">
                {revenue.data?.billableSubscriptions ?? "—"}
              </p>
              {revenue.data && (
                <p className="text-xs text-muted-foreground">
                  {`${revenue.data.activeSubscriptions} active, ${revenue.data.pastDueSubscriptions} past due in USD. Excluded: ${revenue.data.trialingSubscriptions} trialing (any currency)${revenue.data.otherCurrencySubscriptions > 0 ? `, ${revenue.data.otherCurrencySubscriptions} billable in other currencies (below)` : ""}.`}
                </p>
              )}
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
          {revenue.data && revenue.data.otherCurrencies.length > 0 && (
            <p className="mt-4 text-xs text-muted-foreground">
              {`Not included above (other currencies, never summed with USD): ${revenue.data.otherCurrencies
                .map((c) => `${c.mrr.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c.currency.toUpperCase()} from ${c.subscriptions} subscription${c.subscriptions === 1 ? "" : "s"}`)
                .join("; ")}`}
            </p>
          )}
          {revenue.data && revenue.data.unpricedItems > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              {`${revenue.data.unpricedItems} tiered or metered subscription item${revenue.data.unpricedItems === 1 ? " is" : "s are"} excluded from MRR because their monthly amount depends on usage.`}
            </p>
          )}
        </CardContent>
      </Card>

      {invoiceRows ? (
        <Card>
          <CardHeader>
            <CardTitle>Recent Invoices</CardTitle>
            <CardDescription>
              {invoicePages.hasNextPage
                ? `Showing the newest ${invoiceRows.length.toLocaleString()} invoices, newest first. Search and filters apply to loaded invoices only; load more to see older ones. The totals above are computed separately from Stripe.`
                : `Showing all ${invoiceRows.length.toLocaleString()} invoices, newest first.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <InvoiceTable invoices={invoiceRows} />
            {invoicePages.hasNextPage && (
              <div className="flex justify-center p-4">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => invoicePages.fetchNextPage()}
                  disabled={invoicePages.isFetchingNextPage}
                >
                  {invoicePages.isFetchingNextPage ? "Loading..." : "Load more invoices"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <Skeleton className="h-[300px] rounded-xl" />
      )}
    </div>
  )
}
