import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"

export interface CaseSupplyRow {
  id: string
  vendorItemNo: string | null
  materialName: string
  usedCost?: number
  unitCost?: number
  quantity: number
  extendedCost: number
  contractId: string | null
}

export interface CaseProcedureRow {
  id: string
  cptCode: string
}

export interface CaseRow {
  id: string
  caseNumber: string
  facilityId: string
  surgeonName: string | null
  surgeonId: string | null
  dateOfSurgery: string | Date
  primaryCptCode: string | null
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
  reimbursementContractName: string | null
  margin: number
  complianceStatus: string
  supplies: CaseSupplyRow[]
  procedures: CaseProcedureRow[]
}
