import { describe, expect, it, vi } from "vitest"

const { userFindMany, contractFindMany } = vi.hoisted(() => ({
  userFindMany: vi.fn(),
  contractFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { user: { findMany: userFindMany }, contract: { findMany: contractFindMany } },
}))
vi.mock("@/lib/actions/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({}) }))

import { getAdminRecentActivity } from "@/lib/actions/admin/dashboard"

describe("getAdminRecentActivity", () => {
  it("never selects or renders a user's email", async () => {
    userFindMany.mockResolvedValue([
      { id: "u1", name: "Pat Lee", role: "facility", createdAt: new Date("2026-11-30T00:00:00Z") },
    ])
    contractFindMany.mockResolvedValue([])
    const entries = await getAdminRecentActivity()
    const select = userFindMany.mock.calls[0][0].select
    expect(select).toBeDefined()
    expect(select.email).toBeUndefined()
    expect(entries[0].description).toBe("New facility user registered: Pat Lee")
  })
})
