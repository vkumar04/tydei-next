import {
  classifyExpirationSeverity,
  EXPIRING_CONTRACT_WINDOW_DAYS,
  TIER_THRESHOLD_PERCENT,
  type SynthExistingAlert,
} from "@/lib/alerts/synthesizer"
import { isContractInForce, type ContractLifecycleInput } from "@/lib/contracts/lifecycle-status"

export const SUBMISSION_DECISION_ALERT_DAYS = 30

export type VendorAlertType = "expiring_contract" | "tier_threshold" | "submission_decision"

export interface VendorSynthTierProgress {
  tierSpend: number
  nextTierNumber: number
  nextTierThreshold: number
  spendGap: number
  payableStep: boolean
  periodEnd: string
}

export interface VendorSynthContract extends ContractLifecycleInput {
  id: string
  name: string
  facilityName: string | null
  expirationDate: Date
  tier: VendorSynthTierProgress | null
}

export interface VendorSynthSubmission {
  id: string
  contractName: string
  facilityName: string | null
  status: "approved" | "rejected" | "revision_requested"
  reviewedAt: Date
  reviewNotes: string | null
  vendorDivisionId: string | null
}

export interface VendorSynthInput {
  vendorId: string
  now: Date
  contracts: VendorSynthContract[]
  submissions: VendorSynthSubmission[]
  existingAlerts: SynthExistingAlert[]
  tierBasisUnavailableContractIds?: ReadonlySet<string>
}

export interface VendorSynthAlert {
  portalType: "vendor"
  alertType: VendorAlertType
  title: string
  description: string
  severity: "high" | "medium" | "low"
  vendorId: string
  contractId?: string
  actionLink: string
  metadata: Record<string, unknown>
  dedupeKey: string
}

export interface VendorSynthResult {
  toCreate: VendorSynthAlert[]
  toUpdate: {
    id: string
    title: string
    description: string
    severity: VendorSynthAlert["severity"]
    metadata: Record<string, unknown>
  }[]
  toResolve: string[]
}

const DAY_MS = 24 * 60 * 60 * 1000

function money(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`
}

function atFacility(name: string | null): string {
  return name ? ` at ${name}` : ""
}

function expiringAlerts(input: VendorSynthInput): VendorSynthAlert[] {
  const out: VendorSynthAlert[] = []
  for (const c of input.contracts) {
    if (!isContractInForce(c, input.now)) continue
    const days = Math.ceil((c.expirationDate.getTime() - input.now.getTime()) / DAY_MS)
    if (days < 0 || days > EXPIRING_CONTRACT_WINDOW_DAYS) continue
    const dedupeKey = `vendor:expiring_contract:${c.id}`
    const expiration = c.expirationDate.toISOString().slice(0, 10)
    out.push({
      portalType: "vendor",
      alertType: "expiring_contract",
      title: `Contract "${c.name}" expires in ${days} day${days === 1 ? "" : "s"}`,
      description: `Expires ${expiration}${atFacility(c.facilityName)}. Start the renewal conversation.`,
      severity: classifyExpirationSeverity(days),
      vendorId: input.vendorId,
      contractId: c.id,
      actionLink: `/vendor/contracts/${c.id}`,
      metadata: {
        dedupeKey,
        contract_id: c.id,
        contract_name: c.name,
        facility_name: c.facilityName,
        days_until_expiry: days,
        expiration_date: expiration,
      },
      dedupeKey,
    })
  }
  return out
}

function tierAlerts(input: VendorSynthInput): VendorSynthAlert[] {
  const out: VendorSynthAlert[] = []
  for (const c of input.contracts) {
    if (!isContractInForce(c, input.now)) continue
    const t = c.tier
    if (!t || !t.payableStep) continue
    if (t.nextTierThreshold <= 0 || t.spendGap <= 0) continue
    if (t.spendGap / t.nextTierThreshold > TIER_THRESHOLD_PERCENT) continue
    const dedupeKey = `vendor:tier_threshold:${c.id}:${t.nextTierNumber}:${t.periodEnd.slice(0, 10)}`
    out.push({
      portalType: "vendor",
      alertType: "tier_threshold",
      title: `Within ${money(t.spendGap)} of Tier ${t.nextTierNumber} on "${c.name}"`,
      description: `${money(t.spendGap)} more matched spend${atFacility(c.facilityName)} this period reaches Tier ${t.nextTierNumber}.`,
      severity: "medium",
      vendorId: input.vendorId,
      contractId: c.id,
      actionLink: `/vendor/contracts/${c.id}`,
      metadata: {
        dedupeKey,
        contract_id: c.id,
        contract_name: c.name,
        facility_name: c.facilityName,
        current_spend: t.tierSpend,
        tier_threshold: t.nextTierThreshold,
        amount_needed: t.spendGap,
        target_tier: t.nextTierNumber,
        period_end: t.periodEnd,
      },
      dedupeKey,
    })
  }
  return out
}

const DECISION_COPY: Record<
  VendorSynthSubmission["status"],
  { verb: string; severity: VendorSynthAlert["severity"] }
> = {
  approved: { verb: "approved", severity: "low" },
  rejected: { verb: "rejected", severity: "high" },
  revision_requested: { verb: "sent back for revision", severity: "medium" },
}

function submissionAlerts(input: VendorSynthInput): VendorSynthAlert[] {
  const out: VendorSynthAlert[] = []
  const cutoff = input.now.getTime() - SUBMISSION_DECISION_ALERT_DAYS * DAY_MS
  for (const s of input.submissions) {
    if (s.reviewedAt.getTime() < cutoff) continue
    const copy = DECISION_COPY[s.status]
    const dedupeKey = `vendor:submission_decision:${s.id}:${s.status}:${s.reviewedAt.toISOString()}`
    out.push({
      portalType: "vendor",
      alertType: "submission_decision",
      title: `Submission "${s.contractName}" was ${copy.verb}`,
      description: s.reviewNotes
        ? `${s.facilityName ?? "The facility"} noted: ${s.reviewNotes}`
        : `${s.facilityName ?? "The facility"} ${copy.verb} this submission.`,
      severity: copy.severity,
      vendorId: input.vendorId,
      actionLink:
        s.status === "revision_requested"
          ? `/vendor/contracts/pending/${s.id}/edit`
          : "/vendor/contracts",
      metadata: {
        dedupeKey,
        pending_contract_id: s.id,
        contract_name: s.contractName,
        facility_name: s.facilityName,
        decision: s.status,
        reviewed_at: s.reviewedAt.toISOString(),
        vendor_division_id: s.vendorDivisionId,
      },
      dedupeKey,
    })
  }
  return out
}

function dedupeKeyOf(a: SynthExistingAlert): string | null {
  const key = (a.metadata as { dedupeKey?: unknown }).dedupeKey
  return typeof key === "string" ? key : null
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`
}

export function synthesizeVendorAlerts(input: VendorSynthInput): VendorSynthResult {
  const next = [...expiringAlerts(input), ...tierAlerts(input), ...submissionAlerts(input)]
  const nextKeys = new Set(next.map((a) => a.dedupeKey))
  const toCreate: VendorSynthAlert[] = []
  const toUpdate: VendorSynthResult["toUpdate"] = []
  const toResolve: string[] = []

  const existingByKey = new Map<string, SynthExistingAlert[]>()
  for (const a of input.existingAlerts) {
    const key = dedupeKeyOf(a)
    if (!key) continue
    const list = existingByKey.get(key) ?? []
    list.push(a)
    existingByKey.set(key, list)
  }

  for (const alert of next) {
    const matches = existingByKey.get(alert.dedupeKey) ?? []
    if (matches.some((m) => m.status === "dismissed")) continue
    const open = matches.find((m) => m.status === "new_alert" || m.status === "read")
    if (!open) {
      toCreate.push(alert)
      continue
    }
    if (
      open.title !== alert.title ||
      (open.description ?? "") !== alert.description ||
      open.severity !== alert.severity ||
      stableJson(open.metadata) !== stableJson(alert.metadata)
    ) {
      toUpdate.push({
        id: open.id,
        title: alert.title,
        description: alert.description,
        severity: alert.severity,
        metadata: alert.metadata,
      })
    }
  }

  const unavailable = input.tierBasisUnavailableContractIds ?? new Set<string>()
  for (const a of input.existingAlerts) {
    if (a.status !== "new_alert" && a.status !== "read") continue
    const key = dedupeKeyOf(a)
    if (!key || !key.startsWith("vendor:")) continue
    if (nextKeys.has(key)) continue
    if (a.alertType === "tier_threshold" && a.contractId && unavailable.has(a.contractId)) {
      const periodEnd = (a.metadata as { period_end?: unknown }).period_end
      if (typeof periodEnd !== "string" || new Date(periodEnd) > input.now) continue
    }
    toResolve.push(a.id)
  }

  return { toCreate, toUpdate, toResolve }
}
