import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { CreditCard } from "lucide-react"
import { formatCalendarDate } from "@/lib/formatting"
import type { AICredit } from "@/lib/actions/ai-credits"
import { creditPlanLabel, isUnlimitedCreditAllowance } from "@/lib/ai/credit-tiers"

export interface BillingTabProps {
  creditsData: AICredit | null | undefined
  creditsIsLoading: boolean
  onViewCredits: () => void
}

function allowanceLabel(row: AICredit): string {
  return isUnlimitedCreditAllowance(row)
    ? "Unlimited"
    : `${row.monthlyCredits.toLocaleString()} credits / month`
}

export function BillingTab({ creditsData, creditsIsLoading, onViewCredits }: BillingTabProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>
          Your plan and current billing period. Subscription invoices and payment
          methods are managed by the TYDEi team.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {creditsIsLoading ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : creditsData ? (
          <div className="rounded-lg border p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-primary" />
                  <h3 className="text-lg font-semibold">
                    {creditPlanLabel(creditsData.tierId)} plan
                  </h3>
                </div>
                <p className="text-sm text-muted-foreground">
                  AI allowance: {allowanceLabel(creditsData)}
                </p>
              </div>
              <Badge variant="secondary">Active</Badge>
            </div>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Current billing period</dt>
                <dd className="font-medium">
                  {formatCalendarDate(creditsData.billingPeriodStart)} –{" "}
                  {formatCalendarDate(creditsData.billingPeriodEnd)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">AI credits remaining</dt>
                <dd className="font-medium">
                  {isUnlimitedCreditAllowance(creditsData)
                    ? "Unlimited"
                    : creditsData.remaining.toLocaleString()}
                </dd>
              </div>
            </dl>
            <div className="mt-4">
              <Button variant="outline" size="sm" onClick={onViewCredits}>
                View AI credit usage
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No plan is set up for this facility yet.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4">
          <p className="text-sm text-muted-foreground">
            To change your plan, update a payment method or get a copy of an invoice,
            contact us.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/contact">Contact billing</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
