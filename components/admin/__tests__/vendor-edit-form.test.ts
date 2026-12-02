import { describe, it, expect } from "vitest"
import {
  EMPTY_VENDOR_FORM,
  vendorCreatePayload,
  vendorEditForm,
  vendorStatusOptions,
  vendorUpdatePayload,
} from "@/components/admin/vendor-edit-form"
import { adminCreateVendorSchema, adminUpdateVendorSchema } from "@/lib/validators/admin"
import type { AdminVendorRow } from "@/lib/actions/admin/vendors"

const LEGACY: AdminVendorRow = {
  id: "v-1",
  name: "Stryker",
  code: null,
  contactName: "Pat",
  contactEmail: "Pat@Stryker.com",
  status: "pending",
  tier: "standard",
  contractCount: 0,
  userCount: 0,
  divisionCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  canHaveUsers: true,
}

describe("admin vendor edit payload", () => {
  it("a name edit on a vendor with a legacy status validates and does not send status", () => {
    const initial = vendorEditForm(LEGACY)
    const payload = vendorUpdatePayload(initial, { ...initial, name: "Stryker Ortho" })
    expect(payload).toEqual({ name: "Stryker Ortho" })
    expect(adminUpdateVendorSchema.safeParse(payload).success).toBe(true)
  })

  it("an untouched form sends nothing, so a null code is not overwritten with an empty string", () => {
    const initial = vendorEditForm(LEGACY)
    expect(vendorUpdatePayload(initial, { ...initial })).toEqual({})
  })

  it("re-casing the contact email is not a change", () => {
    const initial = vendorEditForm(LEGACY)
    expect(
      vendorUpdatePayload(initial, { ...initial, contactEmail: "pat@stryker.com " }),
    ).toEqual({})
  })

  it("a status the operator changes to a valid value is sent", () => {
    const initial = vendorEditForm(LEGACY)
    const payload = vendorUpdatePayload(initial, { ...initial, status: "active" })
    expect(payload).toEqual({ status: "active" })
    expect(adminUpdateVendorSchema.safeParse(payload).success).toBe(true)
  })

  it("the status select keeps the legacy value visible alongside the valid ones", () => {
    expect(vendorStatusOptions("pending")).toEqual(["active", "inactive", "pending"])
    expect(vendorStatusOptions("active")).toEqual(["active", "inactive"])
  })

  it("the schema still rejects a legacy status, so it is never widened", () => {
    expect(adminUpdateVendorSchema.safeParse({ status: "pending" }).success).toBe(false)
  })

  it("create sends trimmed values and omits blank optionals", () => {
    const payload = vendorCreatePayload({ ...EMPTY_VENDOR_FORM, name: " Acme ", code: " " })
    expect(payload).toEqual({
      name: "Acme",
      code: undefined,
      contactName: undefined,
      contactEmail: undefined,
      tier: "standard",
      status: "active",
    })
    expect(adminCreateVendorSchema.safeParse(payload).success).toBe(true)
  })
})
