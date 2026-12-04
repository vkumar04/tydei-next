import { describe, expect, it, vi } from "vitest"
import type { AlertType } from "@/lib/generated/prisma/client"
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/notifications/prefs"
import {
  alertEmailKey,
  pickAlertsForRecipient,
  splitAlertsForRecipient,
  wantsAlertEmail,
  type AlertCandidate,
} from "@/lib/emails/scheduled/alerts"
import {
  DEFAULT_RENEWAL_CHANNELS,
  DEFAULT_RENEWAL_REMINDER_DAYS,
  planRenewal,
  planRenewalsForRecipient,
  renewalKey,
  renewalThresholds,
  wantsRenewalEmail,
  withinLargestThreshold,
  type RenewalContract,
} from "@/lib/emails/scheduled/renewals"
import { digestDue, digestKey, isoWeekKey } from "@/lib/emails/scheduled/digest"
import { EVERGREEN_DATE } from "@/lib/contracts/evergreen"

vi.mock("@/lib/db", () => ({ prisma: {} }))

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date("2026-12-07T14:00:00Z")

function alert(n: number, severity: string, minutesAgo: number, alertType: AlertType = "off_contract"): AlertCandidate {
  return {
    id: `a${n}`,
    alertType,
    severity,
    createdAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    metadata: { dedupeKey: `off_contract:v${n}:rollup` },
  }
}

describe("alert email selection", () => {
  it("honours the master switch and the per-type toggle", () => {
    expect(wantsAlertEmail(DEFAULT_NOTIFICATION_PREFS, "off_contract")).toBe(true)
    expect(wantsAlertEmail({ ...DEFAULT_NOTIFICATION_PREFS, offContract: false }, "off_contract")).toBe(false)
    expect(wantsAlertEmail({ ...DEFAULT_NOTIFICATION_PREFS, emailEnabled: false }, "rebate_due")).toBe(false)
  })

  it("never emails expiring-contract alerts or types without a toggle", () => {
    expect(wantsAlertEmail(DEFAULT_NOTIFICATION_PREFS, "expiring_contract")).toBe(false)
    expect(wantsAlertEmail(DEFAULT_NOTIFICATION_PREFS, "submission_decision")).toBe(false)
    expect(wantsAlertEmail(DEFAULT_NOTIFICATION_PREFS, "compliance_drop")).toBe(false)
  })

  it("caps a recipient at 5 per run, highest severity first, then newest", () => {
    const alerts = [
      alert(1, "low", 1),
      alert(2, "medium", 5),
      alert(3, "high", 30),
      alert(4, "medium", 2),
      alert(5, "low", 3),
      alert(6, "high", 10),
      alert(7, "medium", 9),
      alert(8, "low", 0),
    ]
    const picked = pickAlertsForRecipient(alerts, (a) => alertEmailKey("facility", "f1", a), () => false)
    expect(picked.map((a) => a.id)).toEqual(["a6", "a3", "a4", "a2", "a7"])
  })

  it("returns the alerts over the cap so they can be recorded as handled", () => {
    const alerts = Array.from({ length: 8 }, (_, i) => alert(i, i < 2 ? "high" : "low", i))
    const { picked, overCap } = splitAlertsForRecipient(
      alerts,
      (a) => alertEmailKey("facility", "f1", a),
      () => false,
    )
    expect(picked).toHaveLength(5)
    expect(overCap.map((a) => a.id)).toEqual(["a5", "a6", "a7"])
  })

  it("skips keys another run already claimed before applying the cap", () => {
    const alerts = [alert(1, "high", 1), alert(2, "high", 2), alert(3, "low", 3)]
    const keyOf = (a: AlertCandidate) => alertEmailKey("facility", "f1", a)
    const claimed = new Set([keyOf(alerts[0])])
    const picked = pickAlertsForRecipient(alerts, keyOf, (k) => claimed.has(k), 2)
    expect(picked.map((a) => a.id)).toEqual(["a2", "a3"])
  })

  it("keys by the alert's dedupe key, scoped to its tenant, so a flapping alert does not re-email", () => {
    const a = alert(1, "high", 0)
    const again = { ...a, id: "a1-recreated" }
    expect(alertEmailKey("facility", "f1", a)).toBe(alertEmailKey("facility", "f1", again))
    expect(alertEmailKey("facility", "f1", a)).not.toBe(alertEmailKey("facility", "f2", a))
    expect(alertEmailKey("vendor", "v1", { id: "x", metadata: {} })).toBe("alert:vendor:v1:x")
  })
})

function contract(daysLeft: number, id = "c1"): RenewalContract {
  return {
    id,
    name: `Contract ${id}`,
    expirationDate: new Date(NOW.getTime() + daysLeft * DAY),
    counterpartyName: "Vendor",
  }
}

const DEFAULTS = renewalThresholds({
  days: DEFAULT_RENEWAL_REMINDER_DAYS,
  channels: DEFAULT_RENEWAL_CHANNELS,
})

describe("renewal reminder planning", () => {
  it("defaults to the 90- and 30-day reminders and ignores a stored 180-day reminder", () => {
    expect(DEFAULTS).toEqual([30, 90])
    expect(renewalThresholds({ days: [180, 90, 30], channels: ["email"] })).toEqual([30, 90])
    expect(renewalThresholds({ days: [180], channels: ["email"] })).toEqual([30, 90])
    expect(renewalThresholds({ days: [], channels: ["email"] })).toEqual([30, 90])
  })

  it("sends one 30-day email for a contract first seen at 25 days and records 90", () => {
    const c = contract(25)
    const plan = planRenewal(c, DEFAULTS, NOW, () => false)
    expect(plan).toMatchObject({ threshold: 30, daysLeft: 25, key: renewalKey(c.id, c.expirationDate, 30) })
    expect(plan?.alsoRecord.sort()).toEqual([renewalKey(c.id, c.expirationDate, 90)])
    const recorded = new Set([plan!.key, ...plan!.alsoRecord])
    expect(planRenewal(c, DEFAULTS, new Date(NOW.getTime() + DAY), (k) => recorded.has(k))).toBeNull()
  })

  it("restarts when the expiration date is extended", () => {
    const c = contract(25)
    const first = planRenewal(c, DEFAULTS, NOW, () => false)!
    const recorded = new Set([first.key, ...first.alsoRecord])
    const extended = contract(85)
    const plan = planRenewal(extended, DEFAULTS, NOW, (k) => recorded.has(k))
    expect(plan?.threshold).toBe(90)
  })

  it("sends nothing without the email channel, past expiration, or on an evergreen contract", () => {
    expect(renewalThresholds({ days: [30], channels: ["in_app"] })).toEqual([])
    expect(planRenewal(contract(0), DEFAULTS, NOW, () => false)).toBeNull()
    expect(
      planRenewal({ ...contract(1), expirationDate: EVERGREEN_DATE }, DEFAULTS, NOW, () => false),
    ).toBeNull()
    expect(planRenewal(contract(200), DEFAULTS, NOW, () => false)).toBeNull()
  })

  it("never sends a larger threshold once a smaller one is recorded for the same term", () => {
    const c = contract(60)
    const recorded = new Set([renewalKey(c.id, c.expirationDate, 90)])
    expect(planRenewal(c, DEFAULTS, NOW, (k) => recorded.has(k))).toBeNull()
    const later = contract(25)
    const r = new Set([renewalKey(later.id, later.expirationDate, 90)])
    expect(planRenewal(later, DEFAULTS, NOW, (k) => r.has(k))).toMatchObject({
      threshold: 30,
      alsoRecord: [],
    })
  })

  it("needs the expiring-contracts toggle as well as email", () => {
    expect(wantsRenewalEmail(DEFAULT_NOTIFICATION_PREFS)).toBe(true)
    expect(wantsRenewalEmail({ ...DEFAULT_NOTIFICATION_PREFS, expiringContracts: false })).toBe(false)
    expect(wantsRenewalEmail({ ...DEFAULT_NOTIFICATION_PREFS, emailEnabled: false })).toBe(false)
  })

  it("only considers contracts within the largest threshold", () => {
    const kept = withinLargestThreshold([contract(180, "a"), contract(181, "b"), contract(5, "c")], [30, 180], NOW)
    expect(kept.map((c) => c.id)).toEqual(["a", "c"])
    expect(withinLargestThreshold([contract(5)], [], NOW)).toEqual([])
  })

  it("caps a recipient at 5 reminders per run, soonest expiration first", () => {
    const contracts = [40, 10, 20, 50, 5, 30, 15].map((d, i) => contract(d, `c${i}`))
    const plans = planRenewalsForRecipient(contracts, DEFAULTS, NOW, () => false)
    expect(plans.map((p) => p.daysLeft)).toEqual([5, 10, 15, 20, 30])
  })
})

describe("weekly digest schedule", () => {
  it("is due on Monday from 13:00 UTC only", () => {
    expect(digestDue(new Date("2026-12-07T14:00:00Z"))).toBe(true)
    expect(digestDue(new Date("2026-12-07T12:59:00Z"))).toBe(false)
    expect(digestDue(new Date("2026-12-08T14:00:00Z"))).toBe(false)
  })

  it("keys by facility and ISO week", () => {
    expect(isoWeekKey(new Date("2026-12-07T14:00:00Z"))).toBe("2026-W50")
    expect(isoWeekKey(new Date("2027-01-01T14:00:00Z"))).toBe("2026-W53")
    expect(isoWeekKey(new Date("2024-12-30T14:00:00Z"))).toBe("2025-W01")
    expect(digestKey("f1", new Date("2026-12-07T23:00:00Z"))).toBe(digestKey("f1", new Date("2026-12-07T14:00:00Z")))
  })
})
