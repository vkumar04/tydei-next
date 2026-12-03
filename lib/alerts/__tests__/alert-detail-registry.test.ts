import { describe, expect, it } from "vitest"

import { AlertType } from "@/lib/generated/prisma/enums"
import type { SynthAlert } from "@/lib/alerts/synthesizer"
import { ALERT_TYPES, isKnownAlertType } from "@/lib/alerts/alert-types"
import {
  ALERT_DETAIL_EXTRACTORS,
  alertDetailFields,
  formatAlertPeriod,
} from "@/lib/alerts/alert-detail-fields"
import { alertDestination } from "@/lib/alerts/alert-destination"
import {
  alertSearchWhere,
  alertStatusFilterWhere,
  clampAlertPage,
  selectionForScope,
  withoutSelected,
} from "@/lib/alerts/alert-list-filters"
import { alertTypeIconConfig } from "@/components/shared/alerts/alert-config"

const synthTypeIsAlertType: AlertType = "tie_in_at_risk" satisfies SynthAlert["alertType"]

function fieldMap(type: AlertType, metadata: Record<string, unknown>) {
  return Object.fromEntries(
    alertDetailFields(type, metadata).map((f) => [f.key, f.value]),
  )
}

describe("alert type registry", () => {
  it("derives the known types from the AlertType enum", () => {
    expect([...ALERT_TYPES].sort()).toEqual(Object.values(AlertType).sort())
    expect(isKnownAlertType(synthTypeIsAlertType)).toBe(true)
    expect(isKnownAlertType("not_a_type")).toBe(false)
  })

  it("has a detail view, icon and destination for every type", () => {
    for (const type of ALERT_TYPES) {
      expect(ALERT_DETAIL_EXTRACTORS[type]).toBeTypeOf("function")
      expect(alertTypeIconConfig[type]).toBeDefined()
      const destination = alertDestination({
        alertType: type,
        actionLink: "/dashboard/alerts",
        contractId: "c1",
        vendorId: "v1",
        metadata: { bundle_id: "b1" },
      })
      expect(destination).not.toBeNull()
      expect(destination?.href.startsWith("/dashboard/")).toBe(true)
    }
  })

  it("includes the synthesizer's newer types", () => {
    for (const type of ["tie_in_at_risk", "compliance_drop", "vendor_inactive"]) {
      expect(isKnownAlertType(type)).toBe(true)
    }
  })
})

describe("alertDetailFields", () => {
  it("renders submission decision fields with a readable decision", () => {
    const fields = fieldMap("submission_decision", {
      contract_name: "Arthrex Usage",
      facility_name: "Lighthouse Surgical Center",
      decision: "revision_requested",
    })
    expect(fields.contract_name).toBe("Arthrex Usage")
    expect(fields.decision).toBe("Revision requested")
  })

  it("renders tie-in bundle fields", () => {
    const fields = fieldMap("tie_in_at_risk", {
      bundle_label: "Ortho bundle",
      compliance_mode: "all_or_nothing",
      members_below_min: 2,
      total_members: 3,
      largest_shortfall: 12500,
    })
    expect(fields.bundle_label).toBe("Ortho bundle")
    expect(fields.compliance_mode).toBe("All or nothing")
    expect(fields.members_below_min).toBe("2 of 3")
    expect(fields.largest_shortfall).toBe("$12,500")
  })

  it("formats compliance-drop percentages without float noise", () => {
    const fields = fieldMap("compliance_drop", {
      prior_pct: 0.834,
      recent_pct: 0.8,
      drop_pp: 0.834 - 0.8,
      window_days: 30,
    })
    expect(fields.prior_pct).toBe("83.4%")
    expect(fields.recent_pct).toBe("80.0%")
    expect(fields.drop_pp).toBe("3.4 percentage points")
  })

  it("renders vendor-inactive day counts", () => {
    const fields = fieldMap("vendor_inactive", {
      days_since_last_purchase: 120,
      threshold_days: 90,
    })
    expect(fields.days_since_last_purchase).toBe("120 days")
    expect(fields.threshold_days).toBe("90 days")
  })

  it("shows calendar dates on the stored day", () => {
    expect(fieldMap("payment_due", { due_date: "2026-03-31", amount: 10 }).due_date).toBe(
      "Mar 31, 2026",
    )
    expect(
      fieldMap("tier_threshold", { period_end: "2026-06-30T00:00:00.000Z" }).period_end,
    ).toBe("Jun 30, 2026")
    expect(formatAlertPeriod("2026-01-01..2026-03-31")).toBe("Jan 1, 2026 – Mar 31, 2026")
    expect(formatAlertPeriod("3 periods")).toBe("3 periods")
  })

  it("ignores malformed metadata", () => {
    expect(alertDetailFields("tie_in_at_risk", { members_below_min: "x" })).toEqual([])
  })
})

describe("alertDestination", () => {
  it("sends off-contract alerts to the vendor's off-contract COG rows", () => {
    expect(
      alertDestination({
        alertType: "off_contract",
        actionLink: "/dashboard/purchase-orders",
        contractId: null,
        vendorId: "v 1",
        metadata: {},
      }),
    ).toEqual({
      href: "/dashboard/cog-data?vendorId=v+1&matchStatus=off_contract_item",
      label: "View Off-Contract Purchases",
    })
  })

  it("sends tie-in alerts to the bundle page", () => {
    expect(
      alertDestination({
        alertType: "tie_in_at_risk",
        actionLink: null,
        contractId: "c1",
        vendorId: null,
        metadata: { bundle_id: "b1" },
      })?.href,
    ).toBe("/dashboard/contracts/bundles/b1")
  })

  it("refuses off-site action links", () => {
    expect(
      alertDestination({
        alertType: "pricing_error",
        actionLink: "https://evil.example/phish",
        contractId: null,
        vendorId: null,
        metadata: {},
      }),
    ).toBeNull()
  })
})

describe("alert list filters", () => {
  it("All applies no status filter", () => {
    expect(alertStatusFilterWhere("all")).toBeNull()
    expect(alertStatusFilterWhere("open")).toEqual({
      status: { in: ["new_alert", "read"] },
    })
    expect(alertStatusFilterWhere("dismissed")).toEqual({ status: "dismissed" })
  })

  it("searches title, description, vendor and contract case-insensitively", () => {
    expect(alertSearchWhere("  ")).toBeNull()
    const where = alertSearchWhere(" Stryker ")
    expect(where?.OR).toHaveLength(4)
    expect(JSON.stringify(where)).toContain('"contains":"Stryker"')
    expect(JSON.stringify(alertSearchWhere("50%_off"))).toContain('"contains":"50\\\\%\\\\_off"')
    expect(JSON.stringify(where)).toContain('"mode":"insensitive"')
  })

  it("clamps the page when the last alert on a later page goes away", () => {
    expect(clampAlertPage(2, 50, 50)).toBe(1)
    expect(clampAlertPage(2, 51, 50)).toBe(2)
    expect(clampAlertPage(3, 0, 50)).toBe(1)
    expect(clampAlertPage(0, 120, 50)).toBe(1)
  })

  it("drops the bulk selection when the page or filters change", () => {
    const selection = { scope: "open|all|all||1", ids: new Set(["a", "b"]) }
    expect([...selectionForScope(selection, "open|all|all||1")]).toEqual(["a", "b"])
    expect(selectionForScope(selection, "open|all|all||2").size).toBe(0)
    expect(selectionForScope(selection, "all|all|all||1").size).toBe(0)
  })

  it("drops a dismissed or resolved alert from the selection", () => {
    const selected = new Set(["a", "b"])
    expect([...withoutSelected(selected, ["a"])]).toEqual(["b"])
    expect(withoutSelected(selected, ["z"])).toBe(selected)
  })
})
