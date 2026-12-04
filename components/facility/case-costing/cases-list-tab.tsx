"use client"

import { useMemo } from "react"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { DataTable } from "@/components/shared/tables/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { Stethoscope } from "lucide-react"
import { calculateMargin } from "@/lib/case-costing/score-calc"
import { caseSupplyCompliance } from "@/lib/case-costing/compliance"
import { casesShownLabel } from "@/lib/case-costing/case-costing-labels"
import { CasesListFilters } from "./cases-list-filters"
import { caseListColumns, type CaseListRow } from "./case-list-columns"
import type { GetCasesForFacilityFilters } from "@/lib/actions/case-costing/cases-list"
import type { CaseRow } from "./case-costing-types"

interface CasesListTabProps {
  data: CaseRow[]
  totalCount: number | null
  isLoading: boolean
  filters: GetCasesForFacilityFilters
  onFiltersChange: (next: GetCasesForFacilityFilters) => void
}

export function CasesListTab({
  data,
  totalCount,
  isLoading,
  filters,
  onFiltersChange,
}: CasesListTabProps) {
  const rows = useMemo<CaseListRow[]>(() => {
    return data.map((c) => {
      const totalSpend = Number(c.totalSpend)
      const totalReimbursement = Number(c.totalReimbursement)
      const margin = calculateMargin({ totalSpend, totalReimbursement })
      const supplies = c.supplies ?? []
      const supplyCount = supplies.length
      const onContractCount = supplies.filter((s) => Boolean(s.contractId)).length
      const compliancePct = caseSupplyCompliance(
        supplies.map((s) => ({
          vendorItemNo: s.vendorItemNo,
          isOnContract: Boolean(s.contractId),
          extendedCost: Number(s.extendedCost),
        })),
      ).compliancePercent
      return {
        id: c.id,
        caseNumber: c.caseNumber,
        surgeon: c.surgeonName ?? "—",
        date: c.dateOfSurgery,
        cpt: c.primaryCptCode ?? "—",
        totalSpend,
        totalReimbursement,
        reimbursementBasis: c.reimbursementBasis,
        reimbursementContractName: c.reimbursementContractName,
        marginPct: margin.marginPct,
        grossMargin: margin.grossMargin,
        trend: margin.trend,
        compliancePct,
        supplyCount,
        onContractCount,
      }
    })
  }, [data])

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Cases</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <CasesListFilters filters={filters} onChange={onFiltersChange} />

          {!isLoading && totalCount !== null && casesShownLabel(rows.length, totalCount) && (
            <p className="text-xs text-muted-foreground" data-testid="cases-shown">
              {casesShownLabel(rows.length, totalCount)}
            </p>
          )}

          {!isLoading && rows.length === 0 ? (
            <EmptyState
              icon={Stethoscope}
              title="No cases match"
              description="Adjust your filters or import case data to see rows here."
            />
          ) : (
            <DataTable
              columns={caseListColumns}
              data={rows}
              isLoading={isLoading}
              enableColumnFilters
              searchKey="caseNumber"
              searchPlaceholder="Search case #…"
              getRowId={(row) => row.id}
              pagination
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
