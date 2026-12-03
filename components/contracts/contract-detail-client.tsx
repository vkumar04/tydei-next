"use client"

import { isContractInForce } from "@/lib/contracts/lifecycle-status"
import { placeholderKeys } from "@/lib/utils/keyed-list"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  ArrowLeft,
  Calendar,
  DollarSign,
  Download,
  HelpCircle,
  Loader2,
  Pencil,
  Percent,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useContract, useDeleteContract } from "@/hooks/use-contracts"
import { useMountTime } from "@/hooks/use-mount-time"
import type { getContract } from "@/lib/actions/contracts/get-contract"
import { getContractPeriods } from "@/lib/actions/contract-periods"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import { calculateTierProgress } from "@/lib/contracts/tier-progress"
import { headlineProjection } from "@/lib/contracts/headline-projection"
import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import type { TierLike, RebateMethodName } from "@/lib/rebates/calculate"
import { ContractTermsDisplay } from "@/components/contracts/contract-terms-display"
import type { TermTierState } from "@/lib/contracts/term-tier-basis"
import { ContractDocumentsList } from "@/components/contracts/contract-documents-list"
import { DocumentUpload } from "@/components/contracts/document-upload"
import { createContractDocument } from "@/lib/actions/contracts/documents"
import { queryKeys } from "@/lib/query-keys"
import { ContractTransactions } from "@/components/contracts/contract-transactions"
import { ContractPricingTab } from "@/components/contracts/contract-pricing-tab"
import { ContractInsightsCards } from "@/components/contracts/contract-insights-cards"
import { ContractAccrualTimeline } from "@/components/contracts/contract-accrual-timeline"
import { ContractPerformanceCharts } from "@/components/contracts/contract-performance-charts"
import dynamic from "next/dynamic"
import { displayContractNumber } from "@/lib/contracts/contract-number"
const RebateForecastCard = dynamic(
  () =>
    import("@/components/contracts/analytics/rebate-forecast-card").then(
      (m) => m.RebateForecastCard,
    ),
  { ssr: false },
)
const PriceReductionCard = dynamic(
  () =>
    import("@/components/contracts/analytics/price-reduction-card").then(
      (m) => m.PriceReductionCard,
    ),
  { ssr: false },
)
const TieInComplianceCard = dynamic(
  () =>
    import("@/components/contracts/analytics/tie-in-compliance-card").then(
      (m) => m.TieInComplianceCard,
    ),
  { ssr: false },
)
const ServiceSlaCard = dynamic(
  () =>
    import("@/components/contracts/analytics/service-sla-card").then(
      (m) => m.ServiceSlaCard,
    ),
  { ssr: false },
)
import { TieInRebateSplit } from "@/components/contracts/tie-in-rebate-split"
import { OverviewTab } from "@/components/contracts/tabs/overview-tab"
import { PerformanceSummary } from "@/components/contracts/tabs/_performance-summary"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"

const AmendmentExtractor = dynamic(
  () => import("@/components/contracts/amendment-extractor").then((m) => m.AmendmentExtractor),
  { ssr: false },
)

const RenewalBriefDialog = dynamic(
  () => import("@/components/contracts/renewal-brief-dialog").then((m) => m.RenewalBriefDialog),
  { ssr: false },
)

const CURRENT_SPEND_SOURCE_LABEL = {
  periods: "Recorded contract periods",
  contract: "On-contract purchases only",
  none: "No purchases matched yet",
} as const

const CURRENT_SPEND_SOURCE_HELP = {
  periods:
    "Spend recorded on this contract's periods that ended in the trailing 12 calendar months.",
  contract:
    "Purchases matched to this contract over the trailing 12 calendar months. Off-contract purchases from the same vendor are not included.",
  none:
    "No purchases are matched to this contract yet, so its spend is $0. Spend with the contract's vendor that is not matched to this contract is not counted.",
} as const

interface ContractDetailClientProps {
  contractId: string
  facilityId: string
  initialContract?: Awaited<ReturnType<typeof getContract>>
  initialPerformanceBundle?: Awaited<
    ReturnType<
      typeof import("@/lib/actions/analytics/contract-performance-bundle").getContractPerformanceBundle
    >
  >
}

export function ContractDetailClient({
  contractId,
  facilityId,
  initialContract,
  initialPerformanceBundle,
}: ContractDetailClientProps) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [periodId, setPeriodId] = useState<string | undefined>(undefined)
  const { data: contract, isLoading } = useContract(contractId, periodId, {
    initialData: initialContract,
  })
  const { data: periods } = useQuery({
    queryKey: queryKeys.contracts.periods(contractId),
    queryFn: () => getContractPeriods(contractId),
    enabled: !!contractId,
  })
  const { data: accrualTimeline } = useQuery({
    queryKey: queryKeys.contracts.accrualTimeline(contractId),
    queryFn: () => getAccrualTimeline(contractId),
    enabled: !!contractId,
  })
  const deleteMutation = useDeleteContract()
  const [showDelete, setShowDelete] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)

  async function handleExportPdf() {
    setExportingPdf(true)
    try {
      const res = await fetch("/api/reports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "contract", id: contractId }),
      })
      if (!res.ok) {
        const msg = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(msg?.error ?? `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `contract-report-${contract?.name?.replace(/[^a-zA-Z0-9._-]/g, "_") ?? contractId}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(
        err instanceof Error && err.message
          ? `Contract export failed: ${err.message}`
          : "Contract export failed",
      )
    } finally {
      setExportingPdf(false)
    }
  }
  const [showAmendment, setShowAmendment] = useState(false)
  const [showRenewalBrief, setShowRenewalBrief] = useState(false)
  const [docDialogOpen, setDocDialogOpen] = useState(false)

  async function handleDocUploaded(doc: {
    name: string
    type: string
    url: string
  }) {
    try {
      await createContractDocument({
        contractId,
        name: doc.name,
        url: doc.url,
        type: doc.type,
      })
      queryClient.invalidateQueries({
        queryKey: queryKeys.contracts.detail(contractId),
      })
      toast.success("Document uploaded")
      setDocDialogOpen(false)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to upload document",
      )
    }
  }

  const mountTime = useMountTime()
  const stats = useMemo(() => {
    if (!contract) return null

    const rebateEarned = Number(contract.rebateEarned ?? 0)
    const rebateEarnedYTD = Number(
      (contract as { rebateEarnedYTD?: number | string | null })
        .rebateEarnedYTD ?? 0,
    )
    const rebateCollected = Number(contract.rebateCollected ?? 0)
    const totalSpend = Number(contract.currentSpend ?? 0)

    const totalValue = Number(contract.totalValue)

    const firstTermWithTiers = contract.terms?.find((t) => t.tiers.length > 0)
    const tiersForEngine: TierLike[] | null = firstTermWithTiers
      ? firstTermWithTiers.tiers.map((t) => ({
          tierNumber: t.tierNumber,
          tierName: t.tierName ?? null,
          spendMin: Number(t.spendMin),
          spendMax: t.spendMax != null ? Number(t.spendMax) : null,
          rebateValue: Number(t.rebateValue),
        }))
      : null
    const tierMethod: RebateMethodName =
      (firstTermWithTiers?.rebateMethod as RebateMethodName | undefined) ??
      "cumulative"
    const termScopedSpendMap = (
      contract as { termScopedSpend?: Record<string, number> }
    ).termScopedSpend
    const termTierStateMap = (
      contract as { termTierState?: Record<string, TermTierState> }
    ).termTierState
    const tierSpend =
      firstTermWithTiers && termTierStateMap?.[firstTermWithTiers.id] !== undefined
        ? termTierStateMap[firstTermWithTiers.id].tierSpend
        : firstTermWithTiers && termScopedSpendMap?.[firstTermWithTiers.id] !== undefined
          ? termScopedSpendMap[firstTermWithTiers.id]
          : totalSpend
    const tierProgress =
      tiersForEngine && tiersForEngine.length > 0
        ? calculateTierProgress(tierSpend, tiersForEngine, tierMethod)
        : null
    const currentTierSourceTier = firstTermWithTiers && tierProgress?.currentTier
      ? firstTermWithTiers.tiers.find(
          (t) => t.tierNumber === tierProgress.currentTier!.tierNumber,
        ) ?? null
      : null
    const atTopTier = !!tierProgress && tierProgress.nextTier === null
    const commitmentPct =
      totalValue > 0 ? Math.round((totalSpend / totalValue) * 100) : 0

    const now = mountTime
    const expDate = new Date(contract.expirationDate)
    const daysUntilExpiration = Math.max(
      0,
      Math.ceil(
        (expDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
      ),
    )

    const spendSource = contract.currentSpendSource
    const vendorScopeSpend = Number(contract.vendorScopeSpend ?? 0)

    return {
      totalValue,
      totalSpend,
      spendSource,
      vendorScopeSpend,
      commitmentPct,
      rebateEarned,
      rebateEarnedYTD,
      rebateCollected,
      daysUntilExpiration,
      expirationDate: contract.expirationDate,
      tierProgress,
      currentTierSourceTier,
      atTopTier,
      hasTiers: !!tierProgress,
      projectedOpenPeriod: headlineProjection(
        contract,
        accrualTimeline?.totals.projected,
        now,
      ),
    }
  }, [contract, mountTime, accrualTimeline])

  const productCategories = useMemo<Array<{ id: string; name: string }>>(() => {
    if (!contract) return []

    const primary = contract.productCategory ?? null
    const joined = (contract.contractCategories ?? [])
      .map((cc) => cc.productCategory)
      .filter(
        (pc): pc is { id: string; name: string } =>
          pc !== null && pc !== undefined,
      )

    const seen = new Set<string>()
    const seenNames = new Set<string>()
    const nameKey = (n: string) => n.trim().toLowerCase().replace(/\s+/g, " ")
    const ordered: Array<{ id: string; name: string }> = []

    if (primary) {
      seen.add(primary.id)
      seenNames.add(nameKey(primary.name))
      ordered.push({ id: primary.id, name: primary.name })
    }

    const rest = joined
      .filter((pc) => !seen.has(pc.id) && !seenNames.has(nameKey(pc.name)))
      .sort((a, b) => a.name.localeCompare(b.name))

    for (const pc of rest) {
      if (seen.has(pc.id) || seenNames.has(nameKey(pc.name))) continue
      seen.add(pc.id)
      seenNames.add(nameKey(pc.name))
      ordered.push({ id: pc.id, name: pc.name })
    }

    return ordered
  }, [contract])

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {placeholderKeys(4).map((k) => (
            <Skeleton key={k} className="h-[120px] w-full" />
          ))}
        </div>
        <Skeleton className="h-[400px] w-full" />
      </div>
    )
  }

  if (!contract) return null

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="mt-0.5"
            onClick={() => router.push("/dashboard/contracts")}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              {contract.name}
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {contract.vendor.name}
              {displayContractNumber(contract) &&
                ` \u00b7 ${displayContractNumber(contract)}`}
            </p>
            {contract.additionalVendors && contract.additionalVendors.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">Group:</span>
                {contract.additionalVendors.map((v: { id: string; name: string; displayName: string | null }) => (
                  <span
                    key={v.id}
                    className="rounded-md border border-border bg-muted/40 px-2 py-0.5 font-medium"
                  >
                    {v.displayName ?? v.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ReadOnlyGuard title="Read-only access can't edit contracts">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  router.push(`/dashboard/contracts/${contractId}/edit`)
                }
              >
                <Pencil className="mr-2 size-4" /> Edit Contract
              </Button>
              <Button variant="outline" onClick={() => setShowAmendment(true)}>
                <Plus className="mr-2 size-4" /> Add Amendment
              </Button>
            </div>
          </ReadOnlyGuard>
          {stats && stats.daysUntilExpiration <= 180 && (
            <Button
              variant="outline"
              onClick={() => setShowRenewalBrief(true)}
            >
              <Sparkles className="mr-2 size-4" /> Generate Renewal Brief
            </Button>
          )}
          <Button onClick={() => void handleExportPdf()} disabled={exportingPdf}>
            {exportingPdf ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <Download className="mr-2 size-4" />
            )}
            Export
          </Button>
          <ReadOnlyGuard title="Read-only access can't delete contracts">
            <Button
              variant="destructive"
              size="icon"
              onClick={() => setShowDelete(true)}
              aria-label="Delete contract"
            >
              <Trash2 className="size-4" />
            </Button>
          </ReadOnlyGuard>
        </div>
      </div>

      {contract.periods && contract.periods.length >= 2 && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Period:</span>
          <Select
            value={periodId ?? "__all__"}
            onValueChange={(v) =>
              setPeriodId(v === "__all__" ? undefined : v)
            }
          >
            <SelectTrigger className="w-[280px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All periods</SelectItem>
              {contract.periods.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {formatCalendarDate(p.periodStart)} – {formatCalendarDate(p.periodEnd)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {stats && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <DollarSign className="size-5" />
              </div>
              <div>
                <p className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                  Contract Value
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex cursor-help items-center">
                          <HelpCircle
                            className="h-3.5 w-3.5 text-muted-foreground"
                            aria-label="Contract Value help"
                          />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[320px] p-3 text-xs">
                        <p>
                          Contract Value is the total dollar figure captured
                          from the agreement — typically the expected or
                          committed spend over the full term. It does not
                          update as spend accrues; Current Spend below shows
                          actual purchase activity against this reference.
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </p>
                <p className="text-2xl font-bold">
                  {stats.totalValue > 0
                    ? formatCurrency(stats.totalValue)
                    : "—"}
                </p>
                {stats.totalValue === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Not specified on contract
                  </p>
                )}
                {stats.totalValue > 0 &&
                  contract.contractType === "tie_in" && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Full-term value incl. capital equipment — Current Spend
                      below is trailing 12 months of consumables only.
                    </p>
                  )}
                {stats.totalValue > 0 &&
                  stats.totalSpend > stats.totalValue &&
                  contract.contractType !== "tie_in" &&
                  contract.contractType !== "capital" && (
                    <p className="mt-0.5 text-xs font-medium text-amber-500">
                      ⚠ Contract Value is lower than the last 12 months of
                      spend ({formatCurrency(stats.totalSpend)}). It may have
                      been entered as an annual figure or mis-keyed — check it.
                    </p>
                  )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-500">
                <TrendingUp className="size-5" />
              </div>
              <div>
                <p className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                  Current Spend (Last 12 Months)
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex cursor-help items-center">
                          <HelpCircle
                            className="h-3.5 w-3.5 text-muted-foreground"
                            aria-label="Current Spend help"
                          />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[320px] p-3 text-xs">
                        <p>{CURRENT_SPEND_SOURCE_HELP[stats.spendSource]}</p>
                        <p className="mt-2">
                          Rebate tiers and projections on the Rebates &amp;
                          Tiers and Overview tabs measure each term against
                          all of the vendor&apos;s spend in that term&apos;s
                          scope, the same basis the rebate accrual uses, so
                          they can be higher than this figure.
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </p>
                <p className="text-2xl font-bold">
                  {formatCurrency(stats.totalSpend)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {CURRENT_SPEND_SOURCE_LABEL[stats.spendSource]} ·{" "}
                  {stats.commitmentPct}% of commitment
                </p>
                {stats.spendSource === "none" && stats.vendorScopeSpend > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {formatCurrency(stats.vendorScopeSpend)} spent with this vendor in the
                    contract&apos;s categories (not counted toward this contract)
                  </p>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
                <Percent className="size-5" />
              </div>
              <div>
                <p className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                  Rebates Earned
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex cursor-help items-center">
                          <HelpCircle
                            className="h-3.5 w-3.5 text-muted-foreground"
                            aria-label="Rebates Earned help"
                          />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[320px] p-3 text-xs">
                        <p>
                          <span className="font-semibold">Lifetime earned:</span>{" "}
                          sums every closed rebate period
                          (payPeriodEnd&nbsp;≤&nbsp;today) on this contract.
                          The YTD figure below the total covers Jan&nbsp;1 of
                          this year through today.
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </p>
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(stats.rebateEarned)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatCurrency(stats.rebateEarnedYTD)} YTD · {formatCurrency(stats.rebateCollected)} collected
                </p>
                {stats.projectedOpenPeriod != null && (
                    <p className="mt-1 inline-flex items-start gap-1 text-xs text-muted-foreground">
                      <span>
                        <span className="font-medium text-foreground">
                          {formatCurrency(stats.projectedOpenPeriod)}
                        </span>{" "}
                        projected for the open period
                      </span>
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex cursor-help items-center">
                              <HelpCircle
                                className="h-3 w-3 text-muted-foreground"
                                aria-label="Projection details"
                              />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-[360px] p-3 text-xs">
                            <p>
                              <span className="font-semibold">
                                Projection, not earned:
                              </span>{" "}
                              what the open rebate period pays on the
                              contract&apos;s matched spend so far, plus the
                              carve-out rebate accrued so far. Carved-out
                              items count toward the tier but are paid only by
                              the carve-out term. This is the same figure as
                              &quot;Projected&quot; on the Accrual Timeline;
                              it becomes earned only when the period closes.
                              Expired contracts show no projection.
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </p>
                  )}
                {(contract.contractType === "tie_in" ||
                  contract.contractType === "capital") && (
                  <TieInRebateSplit
                    contractId={contractId}
                    rebateEarned={stats.rebateEarned}
                  />
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-orange-500">
                <Calendar className="size-5" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">
                  Days Until Expiration
                </p>
                <p className="text-2xl font-bold">
                  {stats.daysUntilExpiration}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatCalendarDate(stats.expirationDate)}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="rebates">Rebates &amp; Tiers</TabsTrigger>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
        </TabsList>

        <OverviewTab
          contract={contract}
          contractId={contractId}
          stats={stats}
          productCategories={productCategories}
          showProjections={isContractInForce(contract, mountTime)}
        />

        <TabsContent value="transactions" className="mt-6">
          <ContractTransactions contractId={contractId} contractType={contract.contractType} />
        </TabsContent>

        <TabsContent value="performance" className="mt-6 space-y-6">
          {contract.contractType === "tie_in" ? (
            <TieInComplianceCard
              contractId={contractId}
              initialData={initialPerformanceBundle?.tieIn ?? undefined}
            />
          ) : null}
          {contract.contractType === "service" ? (
            <ServiceSlaCard contractId={contractId} />
          ) : null}
          {contract.terms?.some((t) => t.termType === "price_reduction") ? (
            <PriceReductionCard contractId={contractId} />
          ) : null}
          <RebateForecastCard
            contractId={contractId}
            initialData={initialPerformanceBundle?.forecast}
          />
          <ContractPerformanceCharts contractId={contractId} />
          <ContractInsightsCards contractId={contractId} />
          <ContractAccrualTimeline
            contractId={contractId}
            hasCarveOutTerm={
              contract.terms?.some((t) => t.termType === "carve_out") ?? false
            }
          />
          {(() => {
            const tierTerm = contract.terms?.find((t) =>
              hasSpendDollarTierLadder(t),
            )
            const carveOutNotice =
              !tierTerm &&
              (contract.terms?.some((t) => t.termType === "carve_out") ?? false)
            return (
              <PerformanceSummary
                periods={periods ?? []}
                totalValue={stats?.totalValue ?? 0}
                carveOutNotice={carveOutNotice}
                evaluationPeriod={
                  (tierTerm?.evaluationPeriod ?? null) as
                    | "monthly"
                    | "quarterly"
                    | "semi_annual"
                    | "annual"
                    | null
                }
                contractTiers={
                  tierTerm?.tiers.map((t) => ({
                    tierNumber: t.tierNumber,
                    spendMin: Number(t.spendMin),
                  })) ?? []
                }
              />
            )
          })()}
        </TabsContent>

        <TabsContent value="rebates" className="mt-6">
          <ContractTermsDisplay
            terms={contract.terms}
            currentSpend={stats?.totalSpend}
            termScopedSpend={
              (contract as { termScopedSpend?: Record<string, number> })
                .termScopedSpend
            }
            termPaidShare={
              (contract as { termPaidShare?: Record<string, number> })
                .termPaidShare
            }
            termTierState={
              (contract as { termTierState?: Record<string, TermTierState> })
                .termTierState
            }
            showProjections={isContractInForce(contract, mountTime)}
            currentMarketShare={contract.currentMarketShare != null ? Number(contract.currentMarketShare) : null}
            complianceRate={contract.complianceRate != null ? Number(contract.complianceRate) : null}
          />
        </TabsContent>

        <TabsContent value="pricing" className="mt-6">
          <ContractPricingTab
            contractId={contractId}
            facilityId={facilityId}
            vendorId={contract.vendorId}
          />
        </TabsContent>

        <TabsContent value="documents" className="mt-6">
          <ContractDocumentsList
            documents={contract.documents}
            contractId={contractId}
            onUpload={() => setDocDialogOpen(true)}
          />
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={showDelete}
        onOpenChange={setShowDelete}
        title="Delete Contract"
        description={`Are you sure you want to delete "${contract.name}"? This action cannot be undone.`}
        onConfirm={async () => {
          await deleteMutation.mutateAsync(contractId)
          router.push("/dashboard/contracts")
        }}
        isLoading={deleteMutation.isPending}
        variant="destructive"
      />

      <AmendmentExtractor
        contractId={contractId}
        open={showAmendment}
        onOpenChange={setShowAmendment}
        onApplied={() => {
          window.location.reload()
        }}
      />

      <DocumentUpload
        contractId={contractId}
        open={docDialogOpen}
        onOpenChange={setDocDialogOpen}
        onUploaded={handleDocUploaded}
      />

      <RenewalBriefDialog
        contractId={contractId}
        contractName={contract.name}
        open={showRenewalBrief}
        onOpenChange={setShowRenewalBrief}
      />
    </div>
  )
}

