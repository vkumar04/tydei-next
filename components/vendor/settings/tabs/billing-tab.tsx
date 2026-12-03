"use client"

import { useQuery } from "@tanstack/react-query"
import { Crown, CreditCard, Info } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { getVendorBilling } from "@/lib/actions/vendor-billing"
import { queryKeys } from "@/lib/query-keys"
import { formatCurrencyIn, formatDate } from "@/lib/formatting"

export interface BillingTabProps {
  vendorId: string
}

function statusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())
}

function EmptyBilling({ title, body }: { title: string; body: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>Your subscription and invoices</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-4">
          <Info className="mt-0.5 size-4 text-muted-foreground" />
          <div className="space-y-1">
            <p className="font-medium">{title}</p>
            <p className="text-sm text-muted-foreground">{body}</p>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export function BillingTab({ vendorId }: BillingTabProps) {
  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.settings.vendorBilling(vendorId),
    queryFn: () => getVendorBilling(),
    staleTime: 5 * 60_000,
  })

  if (isError) {
    return (
      <EmptyBilling
        title="Billing details couldn't be loaded"
        body="Something went wrong loading your billing details. Refresh the page to try again."
      />
    )
  }

  if (isLoading || !data) {
    return <Skeleton className="h-64 w-full rounded-xl" />
  }

  if (data.status === "not_configured" || data.status === "no_customer" || data.status === "no_organization") {
    return (
      <EmptyBilling
        title="No billing account yet"
        body="Your organization has no subscription on file. Contact your account manager to set up billing."
      />
    )
  }

  if (data.status === "unavailable") {
    return (
      <EmptyBilling
        title="Billing details are unavailable right now"
        body="We couldn't reach the billing provider. Try again in a few minutes."
      />
    )
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Current Plan</CardTitle>
          <CardDescription>Your organization&apos;s subscription</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.subscriptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active subscription.</p>
          ) : (
            data.subscriptions.map((sub) => (
              <div key={sub.id} className="rounded-lg border-2 border-primary/20 bg-primary/5 p-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="mb-2 flex items-center gap-2">
                      <Crown className="h-5 w-5 text-primary" />
                      <h3 className="text-lg font-semibold">{sub.planName}</h3>
                    </div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-bold">
                        {formatCurrencyIn(sub.monthlyAmount, sub.currency)}
                      </span>
                      <span className="text-muted-foreground">/month</span>
                    </div>
                  </div>
                  <Badge variant="outline">{statusLabel(sub.status)}</Badge>
                </div>
                {sub.currentPeriodEnd ? (
                  <p className="mt-4 text-sm text-muted-foreground">
                    {sub.cancelAtPeriodEnd ? "Ends" : "Renews"} {formatDate(sub.currentPeriodEnd)}
                  </p>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payment Method</CardTitle>
          <CardDescription>The card on file for your organization</CardDescription>
        </CardHeader>
        <CardContent>
          {data.paymentMethod ? (
            <div className="flex items-center gap-3 rounded-lg border p-4">
              <CreditCard className="size-5 text-muted-foreground" />
              <div>
                <p className="font-medium capitalize">
                  {data.paymentMethod.brand} ending in {data.paymentMethod.last4}
                </p>
                <p className="text-sm text-muted-foreground">
                  Expires {String(data.paymentMethod.expMonth).padStart(2, "0")}/{data.paymentMethod.expYear}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No card on file.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Billing History</CardTitle>
          <CardDescription>Your most recent invoices</CardDescription>
        </CardHeader>
        <CardContent>
          {data.invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No invoices yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.invoices.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell>{formatDate(invoice.date)}</TableCell>
                    <TableCell>{invoice.period ?? "—"}</TableCell>
                    <TableCell>{formatCurrencyIn(invoice.amount, invoice.currency)}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{statusLabel(invoice.status)}</Badge>
                    </TableCell>
                    <TableCell>
                      {invoice.pdfUrl ? (
                        <Button variant="ghost" size="sm" asChild>
                          <a
                            href={invoice.pdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Download invoice ${invoice.number ?? ""} from ${formatDate(invoice.date)}`.replace(/\s+/g, " ")}
                          >
                            Download
                          </a>
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
