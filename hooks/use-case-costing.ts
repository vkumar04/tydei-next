"use client"

import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  getCases,
  importCases,
  importCaseSupplies,
  getCPTAnalysis,
  getCaseCostingReportData,
  deleteAllCases,
} from "@/lib/actions/cases"
import {
  getFacilityPayorContracts,
  calculatePayorMargins,
} from "@/lib/actions/payor-contracts"
import { getTrueMarginReport } from "@/lib/actions/case-costing/true-margin"
import { getSurgeonRebateContribution } from "@/lib/actions/case-costing/surgeon-rebate-contribution"
import { getSurgeonVendorSpend } from "@/lib/actions/case-costing/surgeon-vendor-spend"
import type { CaseInput, CaseSupplyInput } from "@/lib/validators/cases"
import { postImportJson } from "@/lib/api/post-import"
import { setCasePayorContract } from "@/lib/actions/case-costing/payor-link"
import { caseCostingQueries } from "@/components/facility/case-costing/case-costing-queries"

export function useCases(facilityId: string, filters?: Record<string, unknown>) {
  return useQuery({
    queryKey: queryKeys.cases.list(facilityId, filters),
    queryFn: () => getCases({ facilityId, ...filters }),
  })
}

export function useCaseDetail(id: string) {
  return useQuery({ ...caseCostingQueries.caseDetail(id), enabled: !!id })
}

export function useSetCasePayorContract() {
  return useToastMutation(
    async (input: { caseId: string; payorContractId: string | null }) => {
      const result = await setCasePayorContract(input.caseId, input.payorContractId)
      return result.ok ? result.data : result
    },
    {
      invalidate: [
        queryKeys.cases.all,
        queryKeys.cases.payorMarginOptions(),
        queryKeys.cases.payorMarginSummaryBase,
      ],
      success: (r) =>
        r.payorContractId ? "Case linked to the payor contract" : "Payor contract link cleared",
      error: "Could not change the case's payor contract",
    },
  )
}

export function useImportCases() {
  return useToastMutation(
    (input: { facilityId: string; cases: CaseInput[] }) =>
      postImportJson<Awaited<ReturnType<typeof importCases>>>("/api/import-cases", input),
    {
      invalidate: [queryKeys.cases.all],
      success: (result) =>
        `Imported ${result.imported} cases (${result.errors} errors)`,
      error: "Failed to import cases",
      onSuccess: (result) => {
        if (result.dateWarning) toast.warning(result.dateWarning, { duration: 12_000 })
      },
    },
  )
}

export function useDeleteAllCases() {
  return useToastMutation(() => deleteAllCases(), {
    invalidate: [queryKeys.cases.all],
    success: (result) =>
      `Cleared ${result.deleted} prior case${result.deleted === 1 ? "" : "s"}`,
    error: "Failed to clear cases",
  })
}

export function useImportCaseSupplies() {
  return useToastMutation(
    (input: { caseId: string; supplies: CaseSupplyInput[] }) =>
      importCaseSupplies(input),
    {
      invalidate: [queryKeys.cases.all],
      success: (result) =>
        `Imported ${result.imported} supplies (${result.matched} on-contract)`,
      error: "Failed to import supplies",
    },
  )
}

export function useCPTAnalysis(facilityId: string) {
  return useQuery({
    queryKey: queryKeys.cases.cptAnalysis(facilityId),
    queryFn: () => getCPTAnalysis(facilityId),
  })
}

export function useCaseCostingReport(
  facilityId: string,
  filters?: Record<string, unknown>
) {
  return useQuery({
    queryKey: queryKeys.cases.reportData(facilityId, filters),
    queryFn: () => getCaseCostingReportData({ facilityId, ...filters }),
  })
}

export function useSurgeonRebateContribution(
  facilityId: string,
  filters?: Record<string, unknown>,
) {
  return useQuery({
    queryKey: queryKeys.cases.surgeonRebateContribution(facilityId, filters),
    queryFn: () =>
      getSurgeonRebateContribution({ facilityId, ...filters }),
  })
}

export function useSurgeonVendorSpend(
  facilityId: string,
  filters?: Record<string, unknown>,
) {
  return useQuery({
    queryKey: queryKeys.cases.surgeonVendorSpend(facilityId, filters),
    queryFn: () => getSurgeonVendorSpend({ facilityId, ...filters }),
  })
}

export function usePayorContracts() {
  return useQuery({
    queryKey: queryKeys.cases.payorContracts(),
    queryFn: () => getFacilityPayorContracts(),
  })
}

export function usePayorMargins(payorContractId: string | null) {
  return useQuery({
    queryKey: queryKeys.cases.payorMargins(payorContractId ?? ""),
    queryFn: () => calculatePayorMargins({ payorContractId: payorContractId! }),
    enabled: !!payorContractId,
  })
}

export function useTrueMarginReport(
  facilityId: string,
  periodStart: string,
  periodEnd: string,
) {
  return useQuery({
    queryKey: queryKeys.cases.trueMargin(facilityId, periodStart, periodEnd),
    queryFn: () =>
      getTrueMarginReport({ facilityId, periodStart, periodEnd }),
    enabled: !!facilityId && !!periodStart && !!periodEnd,
  })
}
