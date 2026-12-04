"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { Upload, BarChart3, Trash2, Loader2, PencilLine } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { useDeleteAllCases } from "@/hooks/use-case-costing"
import { CaseCostingHero } from "./case-costing-hero"
import { CaseCostingTabs } from "./case-costing-tabs"
import { PayorContractMarginCard } from "./payor-contract-margin-card"
import type { GetCasesForFacilityFilters } from "@/lib/actions/case-costing/cases-list"
import { caseCostingQueries } from "./case-costing-queries"
import type { CaseRow } from "./case-costing-types"
import dynamic from "next/dynamic"

const CaseImportDialog = dynamic(
  () => import("./case-import-dialog").then((m) => m.CaseImportDialog),
  { ssr: false },
)

const ManualCaseEntryDialog = dynamic(
  () => import("./manual-case-entry-dialog").then((m) => m.ManualCaseEntryDialog),
  { ssr: false },
)

interface CaseCostingClientProps {
  facilityId: string
  facilityName: string
}

export function CaseCostingClient({
  facilityId,
  facilityName,
}: CaseCostingClientProps) {
  const [importOpen, setImportOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const deleteAll = useDeleteAllCases()

  const [caseFilters, setCaseFilters] = useState<GetCasesForFacilityFilters>({})

  const casesQuery = useQuery(caseCostingQueries.cases(facilityId, caseFilters))
  const casesCountQuery = useQuery(caseCostingQueries.casesCount(facilityId, caseFilters))

  const scorecardsQuery = useQuery(caseCostingQueries.surgeonScorecards(facilityId))

  const averagesQuery = useQuery(caseCostingQueries.facilityAverages(facilityId))

  const complianceQuery = useQuery(caseCostingQueries.compliance(facilityId))

  const payorMixQuery = useQuery(caseCostingQueries.payorMix(facilityId))

  function refetchAll() {
    casesQuery.refetch()
    scorecardsQuery.refetch()
    averagesQuery.refetch()
    complianceQuery.refetch()
    payorMixQuery.refetch()
  }

  const heroStats = useMemo(() => {
    const totalCases = complianceQuery.data?.perCase.length ?? 0
    const averages = averagesQuery.data
    const summary = complianceQuery.data?.summary
    return {
      totalCases,
      avgCostPerCase: averages?.avgCaseCost ?? 0,
      avgMarginPct: averages?.avgMarginPct ?? null,
      pricedCaseCount: averages?.pricedCaseCount ?? 0,
      marginCaseCount: averages?.caseCount ?? 0,
      contractedReimbursement: averages?.contractedReimbursement ?? 0,
      estimatedReimbursement: averages?.estimatedReimbursement ?? 0,
      estimatedCaseCount: averages?.estimatedCaseCount ?? 0,
      contractedMarginPct: averages?.contractedMarginPct ?? null,
      onContractPct: summary?.compliancePercent ?? 0,
      lowComplianceCases: summary?.casesWithLowCompliance ?? 0,
    }
  }, [averagesQuery.data, complianceQuery.data])

  const heroLoading = averagesQuery.isLoading || complianceQuery.isLoading

  return (
    <div className="space-y-6">
      <CaseCostingHero
        totalCases={heroStats.totalCases}
        avgCostPerCase={heroStats.avgCostPerCase}
        avgMarginPct={heroStats.avgMarginPct}
        pricedCaseCount={heroStats.pricedCaseCount}
        marginCaseCount={heroStats.marginCaseCount}
        contractedReimbursement={heroStats.contractedReimbursement}
        estimatedReimbursement={heroStats.estimatedReimbursement}
        estimatedCaseCount={heroStats.estimatedCaseCount}
        contractedMarginPct={heroStats.contractedMarginPct}
        onContractPct={heroStats.onContractPct}
        lowComplianceCases={heroStats.lowComplianceCases}
        scopeLabel={facilityName}
        isLoading={heroLoading}
      />

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link href="/dashboard/case-costing/reports">
          <Button variant="outline">
            <BarChart3 className="mr-2 h-4 w-4" />
            Reports
          </Button>
        </Link>
        <ReadOnlyGuard title="Read-only access can't change case data">
          <div className="flex flex-wrap items-center gap-2">
          <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <AlertDialogTrigger asChild>
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                disabled={heroStats.totalCases === 0 || deleteAll.isPending}
              >
                {deleteAll.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="mr-2 h-4 w-4" />
                )}
                Delete All Cases
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Delete all {heroStats.totalCases.toLocaleString()} case
                  {heroStats.totalCases === 1 ? "" : "s"}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  This permanently removes every case, along with its supplies
                  and procedures, for {facilityName}. Payor contracts are not
                  affected. This cannot be undone — re-import to restore data.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleteAll.isPending}>
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={deleteAll.isPending}
                  onClick={(e) => {
                    e.preventDefault()
                    deleteAll.mutate(undefined, {
                      onSuccess: () => {
                        refetchAll()
                        setDeleteOpen(false)
                      },
                    })
                  }}
                >
                  {deleteAll.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : null}
                  Delete all cases
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button variant="outline" onClick={() => setManualOpen(true)}>
            <PencilLine className="mr-2 h-4 w-4" />
            Manual entry
          </Button>
          <Button onClick={() => setImportOpen(true)}>
            <Upload className="mr-2 h-4 w-4" />
            Upload Data
          </Button>
          </div>
        </ReadOnlyGuard>
      </div>

      <PayorContractMarginCard />

      <CaseCostingTabs
        facilityId={facilityId}
        cases={{
          data: (casesQuery.data ?? []) as unknown as CaseRow[],
          totalCount: casesCountQuery.data ?? null,
          isLoading: casesQuery.isLoading,
          filters: caseFilters,
          onFiltersChange: setCaseFilters,
        }}
        surgeons={{
          scorecards: scorecardsQuery.data ?? [],
          isLoading: scorecardsQuery.isLoading,
          payorMix: payorMixQuery.data ?? null,
        }}
        financial={{
          averages: averagesQuery.data ?? null,
          scorecards: scorecardsQuery.data ?? [],
          isLoading:
            averagesQuery.isLoading || scorecardsQuery.isLoading,
        }}
        compliance={{
          data: complianceQuery.data ?? null,
          isLoading: complianceQuery.isLoading,
        }}
      />

      <CaseImportDialog
        facilityId={facilityId}
        open={importOpen}
        onOpenChange={setImportOpen}
        onComplete={refetchAll}
      />

      <ManualCaseEntryDialog
        facilityId={facilityId}
        open={manualOpen}
        onOpenChange={setManualOpen}
        onComplete={refetchAll}
      />
    </div>
  )
}
