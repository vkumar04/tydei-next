import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import type { AlertType } from "@/lib/alerts/alert-types"

export type AlertFieldIcon =
  | "money"
  | "calendar"
  | "clock"
  | "items"
  | "percent"
  | "bundle"
  | "document"

export interface AlertDetailField {
  key: string
  label: string
  value: string
  icon: AlertFieldIcon
}

type Metadata = Record<string, unknown>

function num(metadata: Metadata, key: string): number | null {
  const v = metadata[key]
  return typeof v === "number" && Number.isFinite(v) ? v : null
}

function str(metadata: Metadata, key: string): string | null {
  const v = metadata[key]
  return typeof v === "string" && v.trim().length > 0 ? v : null
}

function oneDecimal(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(1)
}

function pct(fraction: number): string {
  return `${oneDecimal(fraction * 100)}%`
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`
}

export function formatAlertPeriod(period: string): string {
  const parts = period.split("..")
  if (parts.length !== 2) return period
  const from = formatCalendarDate(parts[0])
  const to = formatCalendarDate(parts[1])
  if (from === "—" || to === "—") return period
  return `${from} – ${to}`
}

const COMPLIANCE_MODE_LABELS: Record<string, string> = {
  all_or_nothing: "All or nothing",
  proportional: "Proportional",
  cross_vendor: "Cross-vendor",
}

function push(
  out: AlertDetailField[],
  key: string,
  label: string,
  value: string | null,
  icon: AlertFieldIcon,
): void {
  if (value !== null) out.push({ key, label, value, icon })
}

function money(metadata: Metadata, key: string): string | null {
  const v = num(metadata, key)
  return v === null ? null : formatCurrency(v)
}

function calendar(metadata: Metadata, key: string): string | null {
  const v = str(metadata, key)
  if (v === null) return null
  const formatted = formatCalendarDate(v)
  return formatted === "—" ? null : formatted
}

function count(metadata: Metadata, key: string, word: string): string | null {
  const v = num(metadata, key)
  return v === null ? null : plural(v, word)
}

function period(metadata: Metadata): string | null {
  const v = str(metadata, "period")
  return v === null ? null : formatAlertPeriod(v)
}

const DECISION_LABELS: Record<string, string> = {
  approved: "Approved",
  rejected: "Rejected",
  revision_requested: "Revision requested",
}

function decisionLabel(decision: string | null): string | null {
  if (decision === null) return null
  return DECISION_LABELS[decision] ?? decision.replace(/_/g, " ")
}

function genericFields(m: Metadata): AlertDetailField[] {
  const out: AlertDetailField[] = []
  push(out, "invoice_number", "Invoice", str(m, "invoice_number"), "document")
  push(out, "total_amount", "Total Amount", money(m, "total_amount"), "money")
  push(out, "amount", "Amount", money(m, "amount"), "money")
  push(out, "item_count", "Items", count(m, "item_count", "item"), "items")
  push(out, "period", "Period", period(m), "calendar")
  push(out, "due_date", "Due Date", calendar(m, "due_date"), "calendar")
  return out
}

const EXTRACTORS: Record<AlertType, (metadata: Metadata) => AlertDetailField[]> = {
  submission_decision: (m) => {
    const out: AlertDetailField[] = []
    push(out, "contract_name", "Submission", str(m, "contract_name"), "document")
    push(out, "facility_name", "Facility", str(m, "facility_name"), "document")
    push(out, "decision", "Decision", decisionLabel(str(m, "decision")), "document")
    push(out, "reviewed_at", "Reviewed", calendar(m, "reviewed_at"), "calendar")
    return out
  },
  off_contract: (m) => {
    const out: AlertDetailField[] = []
    push(out, "total_amount", "Off-Contract Spend (12 mo)", money(m, "total_amount"), "money")
    push(out, "item_count", "Off-Contract Lines", count(m, "item_count", "line"), "items")
    return out
  },
  expiring_contract: (m) => {
    const out: AlertDetailField[] = []
    push(out, "days_until_expiry", "Days Until Expiry", count(m, "days_until_expiry", "day"), "clock")
    push(out, "annual_value", "Annual Value", money(m, "annual_value"), "money")
    return out
  },
  tier_threshold: (m) => {
    const out: AlertDetailField[] = []
    const tier = num(m, "target_tier")
    push(out, "target_tier", "Next Tier", tier === null ? null : `Tier ${tier}`, "percent")
    push(out, "current_spend", "Qualifying Spend", money(m, "current_spend"), "money")
    push(out, "tier_threshold", "Tier Threshold", money(m, "tier_threshold"), "money")
    push(out, "amount_needed", "Spend Needed", money(m, "amount_needed"), "money")
    push(out, "period_end", "Period Ends", calendar(m, "period_end"), "calendar")
    return out
  },
  rebate_due: (m) => {
    const out: AlertDetailField[] = []
    push(out, "amount", "Outstanding Rebate", money(m, "amount"), "money")
    push(out, "period", "Period", period(m), "calendar")
    return out
  },
  payment_due: (m) => {
    const out: AlertDetailField[] = []
    push(out, "amount", "Amount Due", money(m, "amount"), "money")
    push(out, "due_date", "Due Date", calendar(m, "due_date"), "calendar")
    return out
  },
  pricing_error: genericFields,
  compliance: genericFields,
  compliance_drop: (m) => {
    const out: AlertDetailField[] = []
    const prior = num(m, "prior_pct")
    const recent = num(m, "recent_pct")
    const drop = num(m, "drop_pp")
    const windowDays = num(m, "window_days")
    const suffix = windowDays === null ? "" : ` (${plural(windowDays, "day")})`
    push(out, "prior_pct", `Prior Window On-Contract${suffix}`, prior === null ? null : pct(prior), "percent")
    push(out, "recent_pct", `Recent Window On-Contract${suffix}`, recent === null ? null : pct(recent), "percent")
    push(
      out,
      "drop_pp",
      "Drop",
      drop === null ? null : `${oneDecimal(drop * 100)} percentage points`,
      "percent",
    )
    return out
  },
  vendor_inactive: (m) => {
    const out: AlertDetailField[] = []
    push(
      out,
      "days_since_last_purchase",
      "Days Since Last Purchase",
      count(m, "days_since_last_purchase", "day"),
      "clock",
    )
    push(out, "threshold_days", "Inactivity Threshold", count(m, "threshold_days", "day"), "clock")
    return out
  },
  tie_in_at_risk: (m) => {
    const out: AlertDetailField[] = []
    push(out, "bundle_label", "Bundle", str(m, "bundle_label"), "bundle")
    const mode = str(m, "compliance_mode")
    push(
      out,
      "compliance_mode",
      "Compliance Mode",
      mode === null ? null : (COMPLIANCE_MODE_LABELS[mode] ?? mode.replace(/_/g, " ")),
      "bundle",
    )
    const below = num(m, "members_below_min")
    const total = num(m, "total_members")
    push(
      out,
      "members_below_min",
      "Members Below Minimum",
      below === null ? null : total === null ? String(below) : `${below} of ${total}`,
      "items",
    )
    push(out, "largest_shortfall", "Largest Shortfall", money(m, "largest_shortfall"), "money")
    return out
  },
}

export const ALERT_DETAIL_EXTRACTORS: Readonly<
  Record<AlertType, (metadata: Metadata) => AlertDetailField[]>
> = EXTRACTORS

export function alertDetailFields(
  alertType: AlertType,
  metadata: Metadata,
): AlertDetailField[] {
  return EXTRACTORS[alertType](metadata)
}
