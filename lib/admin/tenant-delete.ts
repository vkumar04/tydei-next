import type {
  FacilityCountOutputType,
  VendorCountOutputType,
} from "@/lib/generated/prisma/models"
import type { Prisma } from "@/lib/generated/prisma/client"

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
  productCategories: block("facility product categor(ies)"),
  facilityAssignments: cleanup,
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
  renewalStageOverrides: cleanup,
}

export interface ScalarReferencePolicy {
  label: string
  count: (tx: Prisma.TransactionClient, id: string) => Promise<number>
}

export const FACILITY_SCALAR_REFERENCES: Record<string, ScalarReferencePolicy> = {
  "VendorCogRecord.facilityId": {
    label: "vendor COG record(s) naming this facility",
    count: (tx, id) => tx.vendorCogRecord.count({ where: { facilityId: id } }),
  },
  "ContractChangeProposal.facilityId": {
    label: "contract change proposal(s)",
    count: (tx, id) => tx.contractChangeProposal.count({ where: { facilityId: id } }),
  },
}

export const VENDOR_SCALAR_REFERENCES: Record<string, ScalarReferencePolicy> = {
  "TieInBundleMember.vendorId": {
    label: "tie-in bundle membership(s)",
    count: (tx, id) => tx.tieInBundleMember.count({ where: { vendorId: id } }),
  },
  "ContractChangeProposal.vendorId": {
    label: "contract change proposal(s)",
    count: (tx, id) => tx.contractChangeProposal.count({ where: { vendorId: id } }),
  },
}

export async function describeScalarReferenceBlockers(
  tx: Prisma.TransactionClient,
  references: Record<string, ScalarReferencePolicy>,
  id: string,
): Promise<string[]> {
  const blockers: string[] = []
  for (const rule of Object.values(references)) {
    const n = await rule.count(tx, id)
    if (n > 0) blockers.push(`${n} ${rule.label}`)
  }
  return blockers
}

export function activeMemberWhere(organizationId: string) {
  return { organizationId, user: { deactivatedAt: null } } satisfies Prisma.MemberWhereInput
}

export async function unlinkDeactivatedMembers(
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<number> {
  const members = await tx.member.findMany({
    where: { organizationId, user: { deactivatedAt: { not: null } } },
    select: { id: true, userId: true },
  })
  if (members.length === 0) return 0
  await tx.session.deleteMany({ where: { userId: { in: members.map((m) => m.userId) } } })
  await tx.member.deleteMany({ where: { id: { in: members.map((m) => m.id) } } })
  return members.length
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
  if (memberCount > 0) blockers.push(`${memberCount} active user(s)`)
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
    `Only a ${noun} with no business data and no active users can be deleted. ` +
    `Deactivated users are unlinked automatically; deactivate or move its active users first, ` +
    `or set its status to Inactive to take it out of service.`
  )
}

export function billingBlockedMessage(
  noun: "facility" | "vendor",
  name: string,
  openSubscriptions: number,
): string {
  return (
    `Cannot delete ${noun} "${name}": it still has ${openSubscriptions} open Stripe subscription(s). ` +
    `Cancel them in Stripe first, or set its status to Inactive to take it out of service.`
  )
}

export function billingUnverifiedMessage(noun: "facility" | "vendor", name: string): string {
  return (
    `Cannot delete ${noun} "${name}": billing couldn't be verified with Stripe, ` +
    `so an open subscription may still exist. Try again later.`
  )
}

export function confirmsTenantName(expected: string, typed: unknown): boolean {
  return typeof typed === "string" && typed.trim() === expected.trim() && expected.trim() !== ""
}
