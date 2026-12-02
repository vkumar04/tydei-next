import { describe, it, expect } from "vitest"
import { buildUpdateInput, editFormFor } from "@/components/admin/user-edit-form"
import type { AdminUserRow } from "@/lib/actions/admin/users"

const USER: AdminUserRow = {
  id: "u-1",
  name: "Dana Reyes",
  email: "Dana.Reyes@Example.com",
  image: null,
  role: "facility",
  userType: "facility",
  organizationName: "Lighthouse Surgical Center",
  facilityId: "fac-1",
  vendorId: null,
  accessTier: "advanced",
  orgRole: "member",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastLoginAt: null,
  deactivatedAt: null,
}

describe("admin user edit payload", () => {
  it("a name-only edit on a mixed-case stored email does not send email", () => {
    const form = { ...editFormFor(USER), name: "Dana R. Reyes" }
    expect(buildUpdateInput(USER, form)).toEqual({ name: "Dana R. Reyes" })
  })

  it("an unchanged form sends nothing", () => {
    expect(buildUpdateInput(USER, editFormFor(USER))).toEqual({})
  })

  it("re-casing or padding the same address is not an email change", () => {
    const form = { ...editFormFor(USER), email: "  dana.reyes@example.COM " }
    expect(buildUpdateInput(USER, form)).toEqual({})
  })

  it("a different address is sent trimmed", () => {
    const form = { ...editFormFor(USER), email: " dana@newmail.com " }
    expect(buildUpdateInput(USER, form)).toEqual({ email: "dana@newmail.com" })
  })

  it("padding on the stored name does not count as a rename", () => {
    const padded = { ...USER, name: "Dana Reyes " }
    expect(buildUpdateInput(padded, editFormFor(padded))).toEqual({})
  })
})
