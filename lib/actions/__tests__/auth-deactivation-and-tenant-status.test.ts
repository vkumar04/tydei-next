import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  authGetSessionMock,
  userFindUniqueMock,
  memberFindFirstMock,
  redirectMock,
  requestHeaders,
} = vi.hoisted(() => ({
  authGetSessionMock: vi.fn(),
  userFindUniqueMock: vi.fn(),
  memberFindFirstMock: vi.fn(),
  redirectMock: vi.fn((url: string): never => {
    throw new Error(`REDIRECT:${url}`)
  }),
  requestHeaders: { current: new Headers() },
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findUnique: userFindUniqueMock },
    member: { findFirst: memberFindFirstMock },
  },
}))
vi.mock("@/lib/auth-server", () => ({
  auth: { api: { getSession: authGetSessionMock } },
}))
vi.mock("next/headers", () => ({ headers: async () => requestHeaders.current }))
vi.mock("next/navigation", () => ({ redirect: redirectMock }))

import {
  requireAdmin,
  requireAuth,
  requireFacility,
  requireVendor,
} from "@/lib/actions/auth"
import { getPrincipal } from "@/lib/auth/principal"
import { AccessDeniedError } from "@/lib/auth/access-denied"

const session = { user: { id: "u-1", email: "u@example.com" } }

function asRender() {
  requestHeaders.current = new Headers()
}
function asAction() {
  requestHeaders.current = new Headers({ "next-action": "abc123" })
}

beforeEach(() => {
  vi.clearAllMocks()
  asRender()
  authGetSessionMock.mockResolvedValue(session)
})

describe("deactivation takes effect while the session cookie is still cached", () => {
  beforeEach(() => {
    userFindUniqueMock.mockResolvedValue({ role: "facility", deactivatedAt: new Date() })
    memberFindFirstMock.mockResolvedValue({
      accessTier: "super",
      organization: { facility: { id: "fac-1", status: "active" }, vendor: null },
    })
  })

  it("getPrincipal returns null for a deactivated user", async () => {
    await expect(getPrincipal()).resolves.toBeNull()
  })

  it("requireAuth redirects a render to /login with the deactivated reason", async () => {
    await expect(requireAuth()).rejects.toThrow("REDIRECT:/login?reason=deactivated")
  })

  it("requireAuth throws AccessDeniedError from a server action", async () => {
    asAction()
    await expect(requireAuth()).rejects.toBeInstanceOf(AccessDeniedError)
    await expect(requireAuth()).rejects.toThrow(/account has been deactivated/i)
    expect(redirectMock).not.toHaveBeenCalled()
  })

  it("requireFacility denies a deactivated facility user", async () => {
    await expect(requireFacility()).rejects.toThrow("REDIRECT:/login?reason=deactivated")
  })

  it("requireAdmin denies a deactivated admin", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "admin", deactivatedAt: new Date() })
    asAction()
    await expect(requireAdmin()).rejects.toBeInstanceOf(AccessDeniedError)
  })

  it("requireAuth denies a deleted user whose cookie still decodes", async () => {
    userFindUniqueMock.mockResolvedValue(null)
    asAction()
    await expect(requireAuth()).rejects.toThrow(/session has expired/i)
  })

  it("a deleted user is sent to a plain /login with no reason", async () => {
    userFindUniqueMock.mockResolvedValue(null)
    await expect(requireAuth()).rejects.toThrow(/^REDIRECT:\/login$/)
  })

  it("an active user is unaffected", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility", deactivatedAt: null })
    await expect(requireAuth()).resolves.toBe(session)
  })
})

describe("membership lookup is deterministic", () => {
  it("getPrincipal orders memberships by createdAt then id", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility", deactivatedAt: null })
    memberFindFirstMock.mockResolvedValue(null)
    await getPrincipal()
    expect(memberFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "u-1" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    )
  })
})

describe("inactive tenants lose portal access", () => {
  function facilityUser(status: string) {
    userFindUniqueMock.mockResolvedValue({ role: "facility", deactivatedAt: null })
    memberFindFirstMock.mockResolvedValue({
      accessTier: "super",
      organization: { facility: { id: "fac-1", status }, vendor: null },
    })
  }
  function vendorUser(status: string) {
    userFindUniqueMock.mockResolvedValue({ role: "vendor", deactivatedAt: null })
    memberFindFirstMock.mockResolvedValue({
      accessTier: "super",
      organization: { facility: null, vendor: { id: "ven-1", status } },
    })
  }

  it("an active facility passes", async () => {
    facilityUser("active")
    const r = await requireFacility()
    expect(r.facility.id).toBe("fac-1")
  })

  it.each(["inactive", "pending", "billing_suspended", "suspended"])(
    "a %s facility is denied with a clear message from an action",
    async (status) => {
      facilityUser(status)
      asAction()
      await expect(requireFacility()).rejects.toThrow(
        "Your organization's access is paused — contact your administrator.",
      )
    },
  )

  it("an inactive facility redirects a render to /login with the tenant_inactive reason", async () => {
    facilityUser("inactive")
    await expect(requireFacility()).rejects.toThrow("REDIRECT:/login?reason=tenant_inactive")
  })

  it("requireAuth-based actions are denied for an inactive facility", async () => {
    facilityUser("inactive")
    asAction()
    await expect(requireAuth()).rejects.toThrow(/organization's access is paused/)
  })

  it("getPrincipal returns null for an inactive tenant", async () => {
    vendorUser("billing_suspended")
    await expect(getPrincipal()).resolves.toBeNull()
  })

  it("a user with no membership keeps today's behaviour", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility", deactivatedAt: null })
    memberFindFirstMock.mockResolvedValue(null)
    await expect(requireAuth()).resolves.toBe(session)
    asAction()
    await expect(requireFacility()).rejects.toThrow(/isn't linked to a facility/)
  })

  it("an active vendor passes", async () => {
    vendorUser("active")
    const r = await requireVendor()
    expect(r.vendor.id).toBe("ven-1")
  })

  it("an inactive vendor is denied", async () => {
    vendorUser("inactive")
    asAction()
    await expect(requireVendor()).rejects.toThrow(/organization's access is paused/)
  })

  it("platform admins are unaffected by tenant status", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "admin", deactivatedAt: null })
    memberFindFirstMock.mockResolvedValue(null)
    await expect(requireAdmin()).resolves.toBe(session)
  })

  it("a platform admin whose primary org is inactive keeps access", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "admin", deactivatedAt: null })
    memberFindFirstMock.mockResolvedValue({
      accessTier: "super",
      organization: { facility: { id: "fac-1", status: "inactive" }, vendor: null },
    })
    await expect(requireAdmin()).resolves.toBe(session)
  })
})
