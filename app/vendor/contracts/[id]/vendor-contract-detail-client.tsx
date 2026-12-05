"use client"

import Link from "next/link"
import { Pencil } from "lucide-react"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { MutateOnly } from "@/components/shared/auth/can"
import { ContractDocumentsList } from "@/components/contracts/contract-documents-list"
import {
  VendorContractOverview,
  type VendorContractExtraTab,
} from "@/components/vendor/contracts/vendor-contract-overview"
import { ContractAmortizationCard } from "@/components/contracts/contract-amortization-card"
import { TieInRebateSplit } from "@/components/contracts/tie-in-rebate-split"
import { ContractAccrualTimeline } from "@/components/contracts/contract-accrual-timeline"
import { ContractDcfTab } from "@/components/vendor/contracts/contract-dcf-tab"
import { ContractDivisionControl } from "@/components/vendor/contracts/contract-division-control"
import { getVendorAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { useQuery } from "@tanstack/react-query"
import { getVendorContractPeriods } from "@/lib/actions/contract-periods"
import { getVendorContractPerformanceHistory } from "@/lib/actions/contracts/performance-history"
import { PerformanceSummary } from "@/components/contracts/tabs/_performance-summary"
import { VendorPricingTable } from "@/components/vendor/contracts/vendor-pricing-table"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import dynamic from "next/dynamic"
const RebateForecastCard = dynamic(
  () =>
    import("@/components/contracts/analytics/rebate-forecast-card").then(
      (m) => m.RebateForecastCard,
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
const ContractPerformanceCharts = dynamic(
  () =>
    import("@/components/contracts/contract-performance-charts").then(
      (m) => m.ContractPerformanceCharts,
    ),
  { ssr: false },
)
import {
  getVendorContractCapitalSchedule,
  getVendorContractCapitalProjection,
} from "@/lib/actions/contracts/tie-in"
import { ContractCapitalProjectionCard } from "@/components/contracts/contract-capital-projection-card"
import { VendorCarveOutCard } from "@/components/vendor/contracts/vendor-carve-out-card"
import type { getVendorContractDetail } from "@/lib/actions/vendor-contracts"
import { queryKeys } from "@/lib/query-keys"

type ContractDetail = Awaited<ReturnType<typeof getVendorContractDetail>>

interface VendorContractDetailClientProps {
  contract: ContractDetail
  sessionVendorId: string
  initialPerformanceBundle?: Awaited<
    ReturnType<
      typeof import("@/lib/actions/analytics/contract-performance-bundle").getContractPerformanceBundle
    >
  >
}

export function VendorContractDetailClient({
  contract,
  sessionVendorId,
  initialPerformanceBundle,
}: VendorContractDetailClientProps) {
  const isCapitalLike =
    contract.contractType === "tie_in" || contract.contractType === "capital"

  const { data: periods } = useQuery({
    queryKey: queryKeys.contracts.vendorPeriods(contract.id),
    queryFn: () => getVendorContractPeriods(contract.id),
  })

  const tierTerm = contract.terms?.find((t) => hasSpendDollarTierLadder(t))
  const carveOutNotice =
    !tierTerm &&
    (contract.terms?.some((t) => t.termType === "carve_out") ?? false)

  const overviewExtra = isCapitalLike ? (
    <TieInRebateSplit
      contractId={contract.id}
      fetcher={getVendorContractCapitalSchedule}
      scope="vendor"
    />
  ) : null

  const extraTabs: VendorContractExtraTab[] = [
    {
      value: "dcf",
      label: "DCF Analysis",
      content: <ContractDcfTab contractId={contract.id} />,
    },
    {
      value: "accruals",
      label: "Accruals",
      content: (
        <ContractAccrualTimeline
          contractId={contract.id}
          fetcher={getVendorAccrualTimeline}
          hasTiers={contract.terms?.some((t) => t.tiers.length > 0) ?? false}
          scope="vendor"
        />
      ),
    },
    ...(isCapitalLike
      ? [
          {
            value: "amortization",
            label: "Amortization",
            content: (
              <>
                <TieInRebateSplit
                  contractId={contract.id}
                  fetcher={getVendorContractCapitalSchedule}
                  scope="vendor"
                />
                <ContractCapitalProjectionCard
                  contractId={contract.id}
                  fetcher={getVendorContractCapitalProjection}
                />
                <ContractAmortizationCard
                  contractId={contract.id}
                  fetcher={getVendorContractCapitalSchedule}
                  scope="vendor"
                  showEndOfTermProjection={false}
                />
              </>
            ),
          },
        ]
      : []),
    {
      value: "performance",
      label: "Performance",
      content: (
        <>
          {contract.contractType === "tie_in" ? (
            <TieInComplianceCard
              contractId={contract.id}
              portal="vendor"
              initialData={initialPerformanceBundle?.tieIn ?? undefined}
            />
          ) : null}
          {contract.contractType === "service" ? (
            <ServiceSlaCard contractId={contract.id} />
          ) : null}
          <VendorCarveOutCard contractId={contract.id} />
          <RebateForecastCard
            contractId={contract.id}
            initialData={initialPerformanceBundle?.forecast}
          />
          <ContractPerformanceCharts
            contractId={contract.id}
            fetcher={getVendorContractPerformanceHistory}
          />
          <PerformanceSummary
            periods={periods ?? []}
            totalValue={Number(contract.totalValue ?? 0)}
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
        </>
      ),
    },
    {
      value: "pricing",
      label: "Pricing",
      content: <VendorPricingTable contractId={contract.id} />,
    },
    {
      value: "documents",
      label: "Documents",
      content: (
        <ContractDocumentsList
          documents={contract.documents}
          contractId={contract.id}
          canManage={false}
        />
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title={contract.name}
        description="Contract details"
        action={
          <div className="flex items-center gap-2">
            <ContractDivisionControl
              contractId={contract.id}
              division={contract.vendorDivision}
              isPrimaryVendor={contract.vendorId === sessionVendorId}
            />
            <MutateOnly>
              <Button asChild variant="outline" size="sm">
                <Link href={`/vendor/contracts/${contract.id}/edit`}>
                  <Pencil className="mr-2 h-4 w-4" />
                  Propose Changes
                </Link>
              </Button>
            </MutateOnly>
          </div>
        }
      />

      <VendorContractOverview
        contract={contract}
        overviewExtra={overviewExtra}
        extraTabs={extraTabs}
      />
    </div>
  )
}
