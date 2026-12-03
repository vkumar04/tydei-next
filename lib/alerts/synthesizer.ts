import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import type {
  ExpiringContractMeta,
  OffContractMeta,
  PaymentDueMeta,
  RebateDueMeta,
  TierThresholdMeta,
} from "./metadata"
import { isContractInForce } from "@/lib/contracts/lifecycle-status"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"

export interface SynthCogRecord {
  id: string
  poNumber: string | null
  vendorId: string | null
  vendorName: string | null
  inventoryNumber: string
  inventoryDescription: string
  unitCost: number
  quantity: number
  extendedPrice: number | null
  contractPrice: number | null
  matchStatus: string
  transactionDate: Date
}

export interface SynthTier {
  tierNumber: number
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType?: string
}

export interface SynthContract {
  id: string
  name: string
  status: string
  expirationDate: Date
  annualValue: number
  vendorId: string
  vendorName: string
  currentSpend: number
  nextStepPayable?: boolean
  targetTierNumber?: number | null
  tiers: SynthTier[]
  tierPeriodEnd?: Date | null
}

export interface SynthRebate {
  id: string
  contractId: string
  contractName: string
  vendorId: string
  vendorName: string
  payPeriodStart: Date
  payPeriodEnd: Date
  rebateEarned: number
  rebateCollected: number
  collectionDate: Date | null
}

export interface SynthPaymentSchedule {
  id: string
  contractId: string
  contractName: string
  vendorId: string
  vendorName: string
  amount: number
  dueDate: Date
  paidAt: Date | null
}

export interface SynthExistingAlert {
  id: string
  alertType: string
  contractId: string | null
  vendorId: string | null
  metadata: Record<string, unknown>
  status: string
  title?: string
  description?: string | null
  severity?: string
}

export interface SynthBundleMember {
  entityId: string
  entityName: string
  currentSpend: number
  minimumSpend: number
}

export interface SynthBundle {
  bundleId: string
  bundleLabel: string
  primaryContractId: string
  complianceMode: "all_or_nothing" | "proportional" | "cross_vendor"
  members: SynthBundleMember[]
}

export interface SynthInvoiceFinding {
  invoiceId: string
  invoiceNumber: string
  vendorId: string
  vendorName: string
  flags: string[]
  overcharge: number
  undercharge: number
  overPoAmount: number
  billedOver?: number
  offContractAmount: number
}

export interface SynthInput {
  facilityId: string
  now?: Date
  cogRecords: SynthCogRecord[]
  contracts: SynthContract[]
  rebates: SynthRebate[]
  paymentSchedules?: SynthPaymentSchedule[]
  bundles?: SynthBundle[]
  existingAlerts: SynthExistingAlert[]
  expiringWindowDays?: number
  tierBasisUnavailableContractIds?: ReadonlySet<string>
  invoiceFindings?: SynthInvoiceFinding[]
}

export interface SynthAlert {
  portalType: "facility"
  alertType:
    | "off_contract"
    | "expiring_contract"
    | "tier_threshold"
    | "rebate_due"
    | "payment_due"
    | "pricing_error"
    | "compliance_drop"
    | "vendor_inactive"
    | "tie_in_at_risk"
  title: string
  description: string
  severity: "high" | "medium" | "low"
  facilityId: string
  contractId?: string
  vendorId?: string
  actionLink?: string
  metadata: Record<string, unknown>
  dedupeKey: string
}

export interface SynthAlertUpdate {
  id: string
  title: string
  description: string
  severity: SynthAlert["severity"]
  metadata: Record<string, unknown>
}

export interface SynthResult {
  toCreate: SynthAlert[]
  toUpdate: SynthAlertUpdate[]
  toResolve: string[]
}

export const OFF_CONTRACT_DOLLAR_THRESHOLD = 1000
export const OFF_CONTRACT_MAX_METADATA_ITEMS = 20
export const OFF_CONTRACT_COUNT_THRESHOLD = 3
export const EXPIRING_CONTRACT_WINDOW_DAYS = 90
export const TIER_THRESHOLD_PERCENT = 0.2
export const PAYMENT_DUE_LEAD_DAYS = 14

function daysBetween(a: Date, b: Date): number {
  return Math.ceil((a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000))
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function dedupeKeyFor(
  alertType: SynthAlert["alertType"],
  primary: string,
  sub?: string | number,
): string {
  return sub === undefined
    ? `${alertType}:${primary}`
    : `${alertType}:${primary}:${sub}`
}

function existingByDedupe(
  existing: SynthExistingAlert[],
  key: string,
): { open: SynthExistingAlert | undefined; dismissed: boolean } {
  const matches = existing.filter((a) => {
    const meta = a.metadata as { dedupeKey?: unknown }
    return typeof meta?.dedupeKey === "string" && meta.dedupeKey === key
  })
  return {
    open: matches.find((a) => a.status !== "dismissed"),
    dismissed: matches.some((a) => a.status === "dismissed"),
  }
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value ?? null)
  }
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`
}

function alertChanged(existing: SynthExistingAlert, next: SynthAlert): boolean {
  if (existing.title !== undefined && existing.title !== next.title) return true
  if (
    existing.description !== undefined &&
    (existing.description ?? "") !== next.description
  ) {
    return true
  }
  if (existing.severity !== undefined && existing.severity !== next.severity) {
    return true
  }
  return stableJson(existing.metadata) !== stableJson(next.metadata)
}

function synthOffContract(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  const byVendor = new Map<
    string,
    {
      vendorName: string
      items: SynthCogRecord[]
    }
  >()

  const window = getTrailing12MonthWindow(now)
  for (const r of input.cogRecords) {
    if (r.matchStatus !== "off_contract_item") continue
    if (!r.vendorId) continue
    if (r.transactionDate < window.start || r.transactionDate > window.end) {
      continue
    }
    const bucket = byVendor.get(r.vendorId)
    if (bucket) {
      bucket.items.push(r)
    } else {
      byVendor.set(r.vendorId, {
        vendorName: r.vendorName ?? "Unknown vendor",
        items: [r],
      })
    }
  }

  for (const [vendorId, { vendorName, items }] of byVendor) {
    const total = items.reduce(
      (sum, i) =>
        sum + (i.extendedPrice ?? i.unitCost * i.quantity),
      0,
    )
    const count = items.length
    if (
      total < OFF_CONTRACT_DOLLAR_THRESHOLD &&
      count < OFF_CONTRACT_COUNT_THRESHOLD
    ) {
      continue
    }

    const poCount = new Set(items.map((i) => i.poNumber ?? "_")).size
    const dedupeKey = dedupeKeyFor("off_contract", vendorId, "rollup")
    keepKeys.add(dedupeKey)

    const topItems = [...items]
      .sort(
        (a, b) =>
          (b.extendedPrice ?? b.unitCost * b.quantity) -
          (a.extendedPrice ?? a.unitCost * a.quantity),
      )
      .slice(0, OFF_CONTRACT_MAX_METADATA_ITEMS)
    const meta: OffContractMeta & { dedupeKey: string } = {
      po_id: "",
      vendor_name: vendorName,
      item_count: count,
      total_amount: Math.round(total * 100) / 100,
      items: topItems.map((i) => ({
        sku: i.inventoryNumber,
        name: i.inventoryDescription,
        quantity: i.quantity,
        unitPrice: i.unitCost,
        contractPrice: i.contractPrice,
      })),
      dedupeKey,
    }
    create.push({
      portalType: "facility",
      alertType: "off_contract",
      title: `$${Math.round(total).toLocaleString()} off-contract spend from ${vendorName} in the last 12 months`,
      description: `${count.toLocaleString()} off-contract line item${count > 1 ? "s" : ""}${poCount > 1 ? ` across ${poCount.toLocaleString()} POs` : ""} in the trailing 12 months. Top items by value attached.`,
      severity: total > 50000 ? "high" : total > 10000 ? "medium" : "low",
      facilityId: input.facilityId,
      vendorId,
      actionLink: `/dashboard/purchase-orders`,
      metadata: meta as unknown as Record<string, unknown>,
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

export function classifyExpirationSeverity(
  daysRemaining: number,
): SynthAlert["severity"] {
  if (daysRemaining <= 14) return "high"
  if (daysRemaining <= 30) return "medium"
  return "low"
}

function synthExpiringContract(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  const windowDays = input.expiringWindowDays ?? EXPIRING_CONTRACT_WINDOW_DAYS

  for (const c of input.contracts) {
    if (!isContractInForce(c, now)) continue
    const days = daysBetween(c.expirationDate, now)
    if (days < 0 || days > windowDays) continue

    const dedupeKey = dedupeKeyFor("expiring_contract", c.id)
    keepKeys.add(dedupeKey)

    const severity = classifyExpirationSeverity(days)

    const meta: ExpiringContractMeta & { dedupeKey: string } = {
      contract_name: c.name,
      contract_id: c.id,
      vendor_name: c.vendorName,
      days_until_expiry: days,
      expiration_date: isoDate(c.expirationDate),
      annual_value: c.annualValue,
      dedupeKey,
    }

    create.push({
      portalType: "facility",
      alertType: "expiring_contract",
      title: `Contract "${c.name}" expires in ${days} day${days === 1 ? "" : "s"}`,
      description: `Expires ${isoDate(c.expirationDate)} with ${c.vendorName}.`,
      severity,
      facilityId: input.facilityId,
      contractId: c.id,
      vendorId: c.vendorId,
      actionLink: `/dashboard/contracts/${c.id}`,
      metadata: meta as unknown as Record<string, unknown>,
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

function synthTierThreshold(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  for (const c of input.contracts) {
    if (!isContractInForce(c, now)) continue
    if (c.tiers.length === 0) continue
    if (c.nextStepPayable === false) continue

    const sorted = [...c.tiers].sort((a, b) => a.spendMin - b.spendMin)
    const above = sorted.filter((t) => c.currentSpend < t.spendMin)
    const nextTier =
      c.targetTierNumber === undefined || c.targetTierNumber === null
        ? above[0]
        : above.find((t) => t.tierNumber === c.targetTierNumber)
    if (!nextTier) continue

    const gap = nextTier.spendMin - c.currentSpend
    const pctRemaining = gap / nextTier.spendMin
    if (pctRemaining > TIER_THRESHOLD_PERCENT) continue

    const dedupeKey = dedupeKeyFor("tier_threshold", c.id, nextTier.tierNumber)
    keepKeys.add(dedupeKey)

    const meta: TierThresholdMeta & { dedupeKey: string } = {
      contract_name: c.name,
      contract_id: c.id,
      current_spend: c.currentSpend,
      tier_threshold: nextTier.spendMin,
      amount_needed: gap,
      target_tier: nextTier.tierNumber,
      tier_rebate: nextTier.rebateValue,
      tier_rebate_type: nextTier.rebateType ?? "percent_of_spend",
      ...(c.tierPeriodEnd ? { period_end: c.tierPeriodEnd.toISOString() } : {}),
      dedupeKey,
    }

    create.push({
      portalType: "facility",
      alertType: "tier_threshold",
      title: `Within $${gap.toLocaleString()} of Tier ${nextTier.tierNumber} on "${c.name}"`,
      description: `$${gap.toLocaleString()} more spend unlocks Tier ${nextTier.tierNumber} with ${c.vendorName}.`,
      severity: "medium",
      facilityId: input.facilityId,
      contractId: c.id,
      vendorId: c.vendorId,
      actionLink: `/dashboard/contracts/${c.id}`,
      metadata: meta as unknown as Record<string, unknown>,
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

function synthRebateDue(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  const byContract = new Map<
    string,
    {
      contractName: string
      vendorName: string
      vendorId: string | undefined
      outstanding: number
      periods: { period: string; period_id: string; amount: number }[]
    }
  >()

  const rowsByContract = new Map<string, SynthRebate[]>()
  for (const p of input.rebates) {
    const rows = rowsByContract.get(p.contractId) ?? []
    rows.push(p)
    rowsByContract.set(p.contractId, rows)
  }

  for (const [contractId, rows] of rowsByContract) {
    const outstanding = sumOutstandingRebates(rows, now)
    const periods = rows.flatMap((p) => {
      const amount = sumOutstandingRebates([p], now)
      return amount > 0
        ? [{ period: `${isoDate(p.payPeriodStart)}..${isoDate(p.payPeriodEnd)}`, period_id: p.id, amount }]
        : []
    })
    const first = rows[0]!
    byContract.set(contractId, {
      contractName: first.contractName,
      vendorName: first.vendorName,
      vendorId: first.vendorId,
      outstanding,
      periods,
    })
  }

  for (const [contractId, c] of byContract) {
    if (Math.round(c.outstanding * 100) <= 0) continue
    const dedupeKey = dedupeKeyFor("rebate_due", contractId)
    keepKeys.add(dedupeKey)

    const n = c.periods.length
    const meta: RebateDueMeta & { dedupeKey: string } = {
      contract_name: c.contractName,
      contract_id: contractId,
      vendor_name: c.vendorName,
      amount: c.outstanding,
      period: n === 1 ? c.periods[0]!.period : n === 0 ? "net of collections" : `${n} periods`,
      period_id: n === 1 ? c.periods[0]!.period_id : "",
      dedupeKey,
    }

    create.push({
      portalType: "facility",
      alertType: "rebate_due",
      title: `Rebate due on "${c.contractName}"`,
      description: `$${Math.round(c.outstanding).toLocaleString()} in earned rebates pending collection from ${c.vendorName}${n > 1 ? ` across ${n} periods` : ""}.`,
      severity: "medium",
      facilityId: input.facilityId,
      contractId,
      vendorId: c.vendorId,
      actionLink: `/dashboard/contracts/${contractId}`,
      metadata: meta as unknown as Record<string, unknown>,
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

function synthPaymentDue(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  const schedules = input.paymentSchedules ?? []
  for (const s of schedules) {
    if (s.paidAt !== null) continue
    const days = daysBetween(s.dueDate, now)
    if (days > PAYMENT_DUE_LEAD_DAYS) continue

    const dedupeKey = dedupeKeyFor("payment_due", s.contractId, s.id)
    keepKeys.add(dedupeKey)

    const severity: SynthAlert["severity"] =
      days <= 0 ? "high" : days <= 3 ? "high" : days <= 7 ? "medium" : "low"

    const meta: PaymentDueMeta & { dedupeKey: string } = {
      contract_name: s.contractName,
      contract_id: s.contractId,
      vendor_name: s.vendorName,
      amount: s.amount,
      due_date: isoDate(s.dueDate),
      dedupeKey,
    }

    create.push({
      portalType: "facility",
      alertType: "payment_due",
      title:
        days < 0
          ? `Payment past due on "${s.contractName}"`
          : `Payment due in ${days} day${days === 1 ? "" : "s"} on "${s.contractName}"`,
      description: `$${s.amount.toLocaleString()} due ${isoDate(s.dueDate)} to ${s.vendorName}.`,
      severity,
      facilityId: input.facilityId,
      contractId: s.contractId,
      vendorId: s.vendorId,
      actionLink: `/dashboard/contracts/${s.contractId}`,
      metadata: meta as unknown as Record<string, unknown>,
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

export const PRICING_ERROR_HIGH_EXPOSURE = 1000

const PRICING_FLAG_PHRASE: Record<string, string> = {
  uom_mismatch: "unit-of-measure mismatch",
  duplicate_invoice: "duplicate invoice number",
  possible_duplicate: "possible duplicate (same total and date)",
  total_mismatch: "stated total differs from the line items",
  ambiguous_contract: "item carried by several contracts with no PO link, so no contract price was assumed",
}

function dollars(amount: number): string {
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function synthPricingError(input: SynthInput): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  for (const f of input.invoiceFindings ?? []) {
    if (f.flags.length === 0) continue
    const dedupeKey = dedupeKeyFor("pricing_error", f.invoiceId)
    keepKeys.add(dedupeKey)

    const parts: string[] = []
    if (f.overcharge > 0) parts.push(`${dollars(f.overcharge)} over contract price`)
    if (f.undercharge > 0) parts.push(`${dollars(f.undercharge)} under contract price`)
    if (f.overPoAmount > 0) parts.push(`${dollars(f.overPoAmount)} over the PO quantity`)
    if (f.offContractAmount > 0) parts.push(`${dollars(f.offContractAmount)} off-contract`)
    for (const flag of f.flags) {
      const phrase = PRICING_FLAG_PHRASE[flag]
      if (phrase) parts.push(phrase)
    }

    const exposure = (f.billedOver ?? f.overcharge + f.overPoAmount) + f.offContractAmount
    const severity: SynthAlert["severity"] =
      f.flags.includes("duplicate_invoice") || exposure >= PRICING_ERROR_HIGH_EXPOSURE
        ? "high"
        : "medium"

    create.push({
      portalType: "facility",
      alertType: "pricing_error",
      title: `Invoice ${f.invoiceNumber} failed validation`,
      description: `${f.vendorName}: ${parts.join("; ")}.`,
      severity,
      facilityId: input.facilityId,
      vendorId: f.vendorId,
      actionLink: `/dashboard/invoice-validation/${f.invoiceId}`,
      metadata: {
        invoice_id: f.invoiceId,
        invoice_number: f.invoiceNumber,
        vendor_name: f.vendorName,
        flags: [...f.flags].sort(),
        overcharge: f.overcharge,
        undercharge: f.undercharge,
        over_po_amount: f.overPoAmount,
        off_contract_amount: f.offContractAmount,
        amount: exposure,
        dedupeKey,
      },
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

export function synthesizePricingErrorAlerts(input: {
  facilityId: string
  invoiceFindings: SynthInvoiceFinding[]
  existingAlerts: SynthExistingAlert[]
}): SynthResult {
  return synthesizeAlertsForFacility({
    facilityId: input.facilityId,
    cogRecords: [],
    contracts: [],
    rebates: [],
    existingAlerts: input.existingAlerts.filter((a) => a.alertType === "pricing_error"),
    invoiceFindings: input.invoiceFindings,
  })
}

function tierAlertPeriodEnded(alert: SynthExistingAlert, now: Date): boolean {
  const periodEnd = (alert.metadata as { period_end?: unknown }).period_end
  if (typeof periodEnd !== "string") return false
  const endMs = Date.parse(periodEnd)
  return Number.isFinite(endMs) && endMs < now.getTime()
}

export function synthesizeAlertsForFacility(input: SynthInput): SynthResult {
  const now = input.now ?? new Date()

  const off = synthOffContract(input, now)
  const exp = synthExpiringContract(input, now)
  const tier = synthTierThreshold(input, now)
  const rebate = synthRebateDue(input, now)
  const payment = synthPaymentDue(input, now)
  const inactive = synthVendorInactive(input, now)
  const tieIn = synthTieInAtRisk(input)
  const compliance = synthComplianceDrop(input, now)
  const pricing = synthPricingError(input)

  const keepKeys = new Set<string>([
    ...pricing.keepKeys,
    ...off.keepKeys,
    ...exp.keepKeys,
    ...tier.keepKeys,
    ...rebate.keepKeys,
    ...payment.keepKeys,
    ...inactive.keepKeys,
    ...tieIn.keepKeys,
    ...compliance.keepKeys,
  ])

  const toResolve: string[] = []
  const tierBasisUnavailable = input.tierBasisUnavailableContractIds ?? new Set<string>()
  for (const a of input.existingAlerts) {
    if (a.status === "dismissed") continue
    const meta = a.metadata as { dedupeKey?: unknown }
    if (typeof meta?.dedupeKey !== "string") continue
    if (a.alertType === "pricing_error" && input.invoiceFindings === undefined) continue
    if (
      a.alertType === "tier_threshold" &&
      a.contractId !== null &&
      tierBasisUnavailable.has(a.contractId) &&
      !tierAlertPeriodEnded(a, now)
    ) {
      continue
    }
    if (!keepKeys.has(meta.dedupeKey)) toResolve.push(a.id)
  }

  const candidates: SynthAlert[] = [
    ...off.create,
    ...exp.create,
    ...tier.create,
    ...rebate.create,
    ...payment.create,
    ...inactive.create,
    ...tieIn.create,
    ...compliance.create,
    ...pricing.create,
  ]

  const toCreate: SynthAlert[] = []
  const toUpdate: SynthAlertUpdate[] = []
  for (const alert of candidates) {
    const { open, dismissed } = existingByDedupe(
      input.existingAlerts,
      alert.dedupeKey,
    )
    if (open) {
      if (alertChanged(open, alert)) {
        toUpdate.push({
          id: open.id,
          title: alert.title,
          description: alert.description,
          severity: alert.severity,
          metadata: alert.metadata,
        })
      }
      continue
    }
    if (dismissed) continue
    toCreate.push(alert)
  }

  return { toCreate, toUpdate, toResolve }
}

export const VENDOR_INACTIVE_THRESHOLD_DAYS = 90

function synthTieInAtRisk(input: SynthInput): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  for (const b of input.bundles ?? []) {
    const belowMin = b.members.filter(
      (m) => m.minimumSpend > 0 && m.currentSpend < m.minimumSpend,
    )
    if (belowMin.length === 0) continue

    const largestGap = belowMin.reduce(
      (max, m) => Math.max(max, m.minimumSpend - m.currentSpend),
      0,
    )
    const dedupeKey = dedupeKeyFor("tie_in_at_risk", b.bundleId)
    keepKeys.add(dedupeKey)

    const severity: "high" | "medium" = b.complianceMode === "all_or_nothing"
      ? "high"
      : "medium"

    create.push({
      portalType: "facility",
      alertType: "tie_in_at_risk",
      title: `Tie-in bundle "${b.bundleLabel}" at risk`,
      description:
        b.complianceMode === "all_or_nothing"
          ? `${belowMin.length} of ${b.members.length} members below minimum — entire rebate at risk.`
          : b.complianceMode === "cross_vendor"
            ? `${belowMin.length} vendor(s) below minimum — facility bonus at risk.`
            : `${belowMin.length} of ${b.members.length} members below minimum — weighted compliance degraded.`,
      severity,
      facilityId: input.facilityId,
      contractId: b.primaryContractId,
      actionLink: `/dashboard/contracts/bundles/${b.bundleId}`,
      metadata: {
        dedupeKey,
        bundle_id: b.bundleId,
        bundle_label: b.bundleLabel,
        compliance_mode: b.complianceMode,
        members_below_min: belowMin.length,
        total_members: b.members.length,
        largest_shortfall: largestGap,
      },
      dedupeKey,
    })
  }

  return { create, keepKeys }
}

export const COMPLIANCE_DROP_THRESHOLD = 0.1
export const COMPLIANCE_DROP_WINDOW_DAYS = 30
export const COMPLIANCE_DROP_MIN_BASELINE_ROWS = 20

function synthComplianceDrop(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  const dayMs = 24 * 60 * 60 * 1000
  const recentStart = new Date(
    now.getTime() - COMPLIANCE_DROP_WINDOW_DAYS * dayMs,
  )
  const priorStart = new Date(
    now.getTime() - 2 * COMPLIANCE_DROP_WINDOW_DAYS * dayMs,
  )

  let recentOn = 0
  let recentTotal = 0
  let priorOn = 0
  let priorTotal = 0
  let priorRows = 0

  for (const r of input.cogRecords) {
    const d = r.transactionDate
    if (!d) continue
    const amt = r.extendedPrice ?? r.unitCost * r.quantity
    if (d >= recentStart && d <= now) {
      recentTotal += amt
      if (r.matchStatus === "on_contract") recentOn += amt
    } else if (d >= priorStart && d < recentStart) {
      priorTotal += amt
      priorRows += 1
      if (r.matchStatus === "on_contract") priorOn += amt
    }
  }

  if (recentTotal <= 0 || priorTotal <= 0) return { create, keepKeys }
  if (priorRows < COMPLIANCE_DROP_MIN_BASELINE_ROWS) {
    return { create, keepKeys }
  }

  const recentPct = recentOn / recentTotal
  const priorPct = priorOn / priorTotal
  const drop = priorPct - recentPct

  if (drop < COMPLIANCE_DROP_THRESHOLD) return { create, keepKeys }

  const dedupeKey = dedupeKeyFor("compliance_drop", input.facilityId)
  keepKeys.add(dedupeKey)

  const severity: "high" | "medium" = drop >= 0.2 ? "high" : "medium"

  create.push({
    portalType: "facility",
    alertType: "compliance_drop",
    title: `On-contract compliance dropped ${(drop * 100).toFixed(1)}pp`,
    description: `${(priorPct * 100).toFixed(1)}% → ${(recentPct * 100).toFixed(1)}% over the last ${COMPLIANCE_DROP_WINDOW_DAYS} days vs the prior ${COMPLIANCE_DROP_WINDOW_DAYS}-day window.`,
    severity,
    facilityId: input.facilityId,
    actionLink: `/dashboard/cog-data`,
    metadata: {
      dedupeKey,
      recent_pct: recentPct,
      prior_pct: priorPct,
      drop_pp: drop,
      window_days: COMPLIANCE_DROP_WINDOW_DAYS,
    },
    dedupeKey,
  })

  return { create, keepKeys }
}

function synthVendorInactive(input: SynthInput, now: Date): {
  create: SynthAlert[]
  keepKeys: Set<string>
} {
  const create: SynthAlert[] = []
  const keepKeys = new Set<string>()

  const lastByVendor = new Map<string, Date>()
  for (const r of input.cogRecords) {
    if (!r.vendorId || !r.transactionDate) continue
    const prev = lastByVendor.get(r.vendorId)
    if (!prev || r.transactionDate > prev) {
      lastByVendor.set(r.vendorId, r.transactionDate)
    }
  }

  const seenVendors = new Set<string>()
  for (const c of input.contracts) {
    if (!isContractInForce(c, now)) continue
    if (seenVendors.has(c.vendorId)) continue
    seenVendors.add(c.vendorId)
    const last = lastByVendor.get(c.vendorId)
    if (!last) continue
    const days = Math.floor(
      (now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24),
    )
    if (days <= VENDOR_INACTIVE_THRESHOLD_DAYS) continue

    const dedupeKey = dedupeKeyFor("vendor_inactive", c.vendorId)
    keepKeys.add(dedupeKey)

    const displayDays = Number.isFinite(days) ? days : null
    create.push({
      portalType: "facility",
      alertType: "vendor_inactive",
      title:
        displayDays != null
          ? `No purchases from ${c.vendorName} in ${displayDays} days`
          : `No recorded purchases from ${c.vendorName}`,
      description: `Active contract "${c.name}" has seen no COG activity in the trailing ${VENDOR_INACTIVE_THRESHOLD_DAYS}-day window.`,
      severity: "medium",
      facilityId: input.facilityId,
      contractId: c.id,
      vendorId: c.vendorId,
      actionLink: `/dashboard/contracts/${c.id}`,
      metadata: {
        dedupeKey,
        vendor_id: c.vendorId,
        vendor_name: c.vendorName,
        days_since_last_purchase: displayDays,
        threshold_days: VENDOR_INACTIVE_THRESHOLD_DAYS,
      },
      dedupeKey,
    })
  }

  return { create, keepKeys }
}
