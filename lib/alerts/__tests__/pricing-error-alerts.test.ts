import { describe, expect, it } from "vitest"
import {
  synthesizeAlertsForFacility,
  synthesizePricingErrorAlerts,
  type SynthExistingAlert,
  type SynthInvoiceFinding,
} from "@/lib/alerts/synthesizer"

function finding(overrides: Partial<SynthInvoiceFinding> = {}): SynthInvoiceFinding {
  return {
    invoiceId: "inv-1",
    invoiceNumber: "QA-INV-1002",
    vendorId: "ven-1",
    vendorName: "Smith & Nephew",
    flags: ["price_variance"],
    overcharge: 90.5,
    undercharge: 0,
    overPoAmount: 0,
    offContractAmount: 0,
    ...overrides,
  }
}

function existingFrom(
  created: ReturnType<typeof synthesizePricingErrorAlerts>["toCreate"][number],
  status = "new_alert",
): SynthExistingAlert {
  return {
    id: "alert-1",
    alertType: created.alertType,
    contractId: null,
    vendorId: created.vendorId ?? null,
    metadata: created.metadata,
    status,
    title: created.title,
    description: created.description,
    severity: created.severity,
  }
}

describe("pricing_error alerts from invoice validation", () => {
  it("raises one facility-portal alert per invoice with findings, linked to the invoice", () => {
    const result = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [],
    })
    expect(result.toCreate).toHaveLength(1)
    expect(result.toCreate[0]).toMatchObject({
      portalType: "facility",
      alertType: "pricing_error",
      facilityId: "fac-1",
      vendorId: "ven-1",
      severity: "medium",
      title: "Invoice QA-INV-1002 failed validation",
      description: "Smith & Nephew: $90.50 over contract price.",
      actionLink: "/dashboard/invoice-validation/inv-1",
    })
    expect(result.toCreate[0]!.contractId).toBeUndefined()
  })

  it("is high severity for a duplicate or for $1,000 or more of exposure", () => {
    const result = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [
        finding({ invoiceId: "dup", flags: ["duplicate_invoice"], overcharge: 0 }),
        finding({ invoiceId: "off", flags: ["off_contract"], overcharge: 0, offContractAmount: 1200 }),
        finding({ invoiceId: "po", flags: ["quantity_over_po"], overcharge: 0, overPoAmount: 834.96 }),
      ],
      existingAlerts: [],
    })
    expect(result.toCreate.map((a) => a.severity)).toEqual(["high", "high", "medium"])
    expect(result.toCreate[2]!.description).toBe("Smith & Nephew: $834.96 over the PO quantity.")
  })

  it("does nothing when the open alert already says the same thing", () => {
    const first = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [],
    })
    const again = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [existingFrom(first.toCreate[0]!)],
    })
    expect(again).toEqual({ toCreate: [], toUpdate: [], toResolve: [] })
  })

  it("updates the open alert when the findings change", () => {
    const first = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [],
    })
    const changed = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding({ overcharge: 120 })],
      existingAlerts: [existingFrom(first.toCreate[0]!)],
    })
    expect(changed.toCreate).toEqual([])
    expect(changed.toUpdate).toHaveLength(1)
    expect(changed.toUpdate[0]).toMatchObject({
      id: "alert-1",
      description: "Smith & Nephew: $120.00 over contract price.",
    })
  })

  it("resolves the alert once the invoice has no open finding (dispute closed or approved)", () => {
    const first = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [],
    })
    const after = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [],
      existingAlerts: [existingFrom(first.toCreate[0]!)],
    })
    expect(after.toResolve).toEqual(["alert-1"])
  })

  it("does not recreate an alert the user dismissed", () => {
    const first = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [],
    })
    const after = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [existingFrom(first.toCreate[0]!, "dismissed")],
    })
    expect(after).toEqual({ toCreate: [], toUpdate: [], toResolve: [] })
  })

  it("leaves hand-made pricing alerts and other alert types alone", () => {
    const legacy: SynthExistingAlert = {
      id: "seeded",
      alertType: "pricing_error",
      contractId: "c-1",
      vendorId: null,
      metadata: {},
      status: "new_alert",
    }
    const other: SynthExistingAlert = {
      id: "rebate",
      alertType: "rebate_due",
      contractId: "c-1",
      vendorId: null,
      metadata: { dedupeKey: "rebate_due:c-1" },
      status: "new_alert",
    }
    const result = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [],
      existingAlerts: [legacy, other],
    })
    expect(result.toResolve).toEqual([])
  })

  it("a full synthesis without invoice findings keeps open pricing alerts", () => {
    const first = synthesizePricingErrorAlerts({
      facilityId: "fac-1",
      invoiceFindings: [finding()],
      existingAlerts: [],
    })
    const full = synthesizeAlertsForFacility({
      facilityId: "fac-1",
      cogRecords: [],
      contracts: [],
      rebates: [],
      existingAlerts: [existingFrom(first.toCreate[0]!)],
    })
    expect(full.toResolve).toEqual([])
    const withFindings = synthesizeAlertsForFacility({
      facilityId: "fac-1",
      cogRecords: [],
      contracts: [],
      rebates: [],
      existingAlerts: [existingFrom(first.toCreate[0]!)],
      invoiceFindings: [],
    })
    expect(withFindings.toResolve).toEqual(["alert-1"])
  })
})
