import type {
  FacilityCountOutputType,
  VendorCountOutputType,
} from "@/lib/generated/prisma/models"

export type TenantRelationPolicy =
  | { kind: "blocker"; label: string }
  | { kind: "cleanup" }

export type FacilityRelation = keyof FacilityCountOutputType
export type VendorRelation = keyof VendorCountOutputType

const block = (label: string): TenantRelationPolicy => ({ kind: "blocker", label })
const cleanup: TenantRelationPolicy = { kind: "cleanup" }

export const FACILITY_RELATION_POLICY: Record<FacilityRelation, TenantRelationPolicy> = {
  contracts: block("contract(s)"),
  pendingContracts: block("vendor contract submission(s)"),
  cogRecords: block("COG record(s)"),
  pricingFiles: block("pricing file(s)"),
  fileImports: block("file import(s)"),
  purchaseOrders: block("purchase order(s)"),
  invoices: block("invoice(s)"),
  alerts: block("alert(s)"),
  contractPeriods: block("contract period rollup(s)"),
  rebates: block("rebate(s)"),
  payments: block("payment(s)"),
  creditEntries: block("credit(s)"),
  cases: block("case(s)"),
  surgeonUsages: block("surgeon usage record(s)"),
  connections: block("vendor connection(s)"),
  featureFlags: cleanup,
  aiCredits: block("AI credit ledger(s)"),
  reportSchedules: block("report schedule(s)"),
  contractFacilities: block("multi-facility contract participation(s)"),
  payorContracts: block("payor contract(s)"),
  rebateInsightCaches: cleanup,
  rebateInsightFlags: block("rebate insight flag(s)"),
  crossVendorTieIns: block("cross-vendor tie-in(s)"),
  vendorNameMappings: block("vendor name mapping(s)"),
  categoryMappings: block("category mapping(s)"),
  facilityAssignments: block("user facility assignment(s)"),
  proposalEvaluations: block("proposal evaluation(s)"),
  payorVolumeDatasets: block("payor volume dataset(s)"),
  proformaStatements: block("proforma statement(s)"),
}

export const VENDOR_RELATION_POLICY: Record<VendorRelation, TenantRelationPolicy> = {
  childVendors: block("child vendor(s)"),
  contracts: block("contract(s)"),
  pendingContracts: block("contract submission(s)"),
  cogRecords: block("COG record(s)"),
  pricingFiles: block("pricing file(s)"),
  fileImports: block("file import(s)"),
  purchaseOrders: block("purchase order(s)"),
  invoices: block("invoice(s)"),
  alerts: block("alert(s)"),
  vendorNameMappings: block("facility vendor name mapping(s)"),
  connections: block("facility connection(s)"),
  aiCredits: block("AI credit ledger(s)"),
  divisions: block("division(s)"),
  productBenchmarks: block("product benchmark(s)"),
  crossVendorTieInMembers: block("cross-vendor tie-in membership(s)"),
  vendorCogRecords: block("vendor COG record(s)"),
  aliases: cleanup,
  payorVolumeDatasets: block("payor volume dataset(s)"),
  dividendProposals: block("dividend proposal(s)"),
  proformaStatements: block("proforma statement(s)"),
  medicareRateSets: block("Medicare rate set(s)"),
  medicareRateOverrides: block("Medicare rate override(s)"),
  contractDcfLinks: block("contract DCF link(s)"),
}

export function relationCountSelect<K extends string>(
  policy: Record<K, TenantRelationPolicy>,
): Record<K, true> {
  const select = {} as Record<K, true>
  for (const key of Object.keys(policy) as K[]) select[key] = true
  return select
}

export function describeDeleteBlockers<K extends string>(
  policy: Record<K, TenantRelationPolicy>,
  counts: Record<K, number>,
  memberCount: number,
): string[] {
  const blockers: string[] = []
  if (memberCount > 0) blockers.push(`${memberCount} user membership(s)`)
  for (const key of Object.keys(policy) as K[]) {
    const rule = policy[key]
    const n = counts[key] ?? 0
    if (rule.kind === "blocker" && n > 0) blockers.push(`${n} ${rule.label}`)
  }
  return blockers
}

export function deleteBlockedMessage(
  noun: "facility" | "vendor",
  name: string,
  blockers: string[],
): string {
  return (
    `Cannot delete ${noun} "${name}": it still has ${blockers.join(", ")}. ` +
    `Only a ${noun} with no business data and no users can be deleted. ` +
    `Remove or deactivate its users first, or set its status to Inactive to take it out of service.`
  )
}

export function confirmsTenantName(expected: string, typed: unknown): boolean {
  return typeof typed === "string" && typed.trim() === expected.trim() && expected.trim() !== ""
}
