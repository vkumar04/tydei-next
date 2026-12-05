import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Bot,
  Sparkles,
  TrendingUp,
  FileText,
} from "lucide-react"
import { AI_CREDIT_COSTS } from "@/lib/ai/config"
import { creditPlanLabel, monthlyCreditAllowanceLabel } from "@/lib/ai/credit-tiers"
import { aiActionLabel, aiCreditTotalsByAction } from "@/lib/ai/action-labels"
import type {
  AICredit,
  AIUsageRecord,
  AIUsageBreakdown,
} from "@/lib/actions/ai-credits"


export interface AICreditsTabProps {
  creditsData: AICredit | null | undefined
  usageData: AIUsageRecord[] | undefined
  breakdownData?: AIUsageBreakdown[] | undefined
}

export function AICreditsTab({
  creditsData,
  usageData,
  breakdownData,
}: AICreditsTabProps) {
  const totalByAction = aiCreditTotalsByAction(breakdownData, usageData)

  const planLabel = creditsData?.tierId ? creditPlanLabel(creditsData.tierId) : "—"
  const allowanceLabel = creditsData ? monthlyCreditAllowanceLabel(creditsData) : "No plan"

  return (
    <>
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Credits Used</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              {creditsData ? creditsData.usedCredits.toLocaleString() : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {creditsData ? (
              <div className="space-y-2">
                <Progress
                  value={Math.min(
                    100,
                    Math.round(
                      (creditsData.usedCredits /
                        Math.max(
                          1,
                          creditsData.monthlyCredits +
                            creditsData.rolloverCredits,
                        )) *
                        100,
                    ),
                  )}
                  className="h-2"
                />
                <p className="text-xs text-muted-foreground">
                  {Math.round(
                    (creditsData.usedCredits /
                      Math.max(
                        1,
                        creditsData.monthlyCredits + creditsData.rolloverCredits,
                      )) *
                      100,
                  )}
                  % of{" "}
                  {(
                    creditsData.monthlyCredits + creditsData.rolloverCredits
                  ).toLocaleString()}{" "}
                  this period
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Loading…</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Remaining Credits</CardDescription>
            <CardTitle className="text-3xl tabular-nums text-green-600 dark:text-green-400">
              {creditsData ? creditsData.remaining.toLocaleString() : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              {creditsData?.rolloverCredits
                ? `Includes ${creditsData.rolloverCredits.toLocaleString()} rollover credits`
                : "Resets at end of billing period"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Current Plan</CardDescription>
            <CardTitle className="text-xl flex items-center gap-2">
              {planLabel}
              <Badge variant="secondary">{allowanceLabel}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Button variant="outline" size="sm" className="w-full">
              <TrendingUp className="h-4 w-4 mr-2" />
              Upgrade Plan
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5" />
            Usage by Feature
          </CardTitle>
          <CardDescription>See which AI features are consuming the most credits</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Feature</TableHead>
                <TableHead className="text-center">Credits/Use</TableHead>
                <TableHead className="text-right">Total Credits</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Object.entries(AI_CREDIT_COSTS).map(([action, cost]) => {
                return (
                  <TableRow key={action}>
                    <TableCell className="font-medium">{aiActionLabel(action)}</TableCell>
                    <TableCell className="text-center text-muted-foreground">{cost}</TableCell>
                    <TableCell className="text-right">
                      {totalByAction === null
                        ? "—"
                        : (totalByAction.get(action) ?? 0).toLocaleString()}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {usageData && usageData.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" />
              Recent AI Activity
            </CardTitle>
            <CardDescription>Last 10 AI actions in your organization</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {usageData.slice(0, 10).map((record) => (
                <div key={record.id} className="flex items-center justify-between py-2 border-b last:border-0">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10">
                      <Sparkles className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">{record.description}</p>
                      <p className="text-xs text-muted-foreground">
                        {record.userName} - {new Date(record.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                  <Badge variant="outline">{record.creditsUsed} credits</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Credit Costs Reference</CardTitle>
          <CardDescription>How many credits each AI feature uses</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(AI_CREDIT_COSTS).map(([action, cost]) => (
              <div key={action} className="flex items-center justify-between p-3 rounded-lg border">
                <span className="text-sm">{aiActionLabel(action)}</span>
                <Badge variant="secondary">{cost} credits</Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </>
  )
}
