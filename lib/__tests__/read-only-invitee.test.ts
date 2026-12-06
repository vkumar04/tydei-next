import { describe, it, expect, vi, beforeEach } from "vitest"

const state = vi.hoisted(() => ({
  invitationTier: null as string | null,
  memberTier: "super" as string,
}))

vi.mock("@/lib/db", () => {
  const client = {
    organization: {
      findUnique: async () => ({ facility: { id: "f-1" }, vendor: null }),
    },
    user: {
      findUnique: async () => ({ role: "facility" }),
      update: async () => ({}),
    },
    invitation: {
      findFirst: async () => ({ accessTier: state.invitationTier }),
    },
    member: {
      updateMany: async ({ data }: { data: { accessTier: string } }) => {
        state.memberTier = data.accessTier
        return { count: 1 }
      },
    },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  }
  return { prisma: client }
})

vi.unmock("@/lib/actions/auth-permissions")

vi.mock("@/lib/auth/principal", () => ({
  getPrincipal: async () => ({
    userId: "u-1",
    role: "facility",
    accessTier: state.memberTier,
  }),
}))

import { finalizeAcceptedMembership } from "@/lib/auth-server"
import { requireCanMutate } from "@/lib/actions/auth-permissions"

beforeEach(() => {
  state.invitationTier = null
  state.memberTier = "super"
})

describe("an invitee accepted with read-only access", () => {
  it("cannot mutate after accepting a read-only invitation", async () => {
    state.invitationTier = "user"
    await finalizeAcceptedMembership({
      userId: "u-1",
      organizationId: "org-f",
      resetAccessTier: true,
      invitationId: "inv-1",
    })
    expect(state.memberTier).toBe("user")
    await expect(requireCanMutate()).rejects.toThrow("Your access is read-only")
  })

  it("an invitation with no stored tier also lands read-only", async () => {
    await finalizeAcceptedMembership({
      userId: "u-1",
      organizationId: "org-f",
      resetAccessTier: true,
      invitationId: "inv-1",
    })
    await expect(requireCanMutate()).rejects.toThrow("Your access is read-only")
  })

  it("an advanced invitation can mutate", async () => {
    state.invitationTier = "advanced"
    await finalizeAcceptedMembership({
      userId: "u-1",
      organizationId: "org-f",
      resetAccessTier: true,
      invitationId: "inv-1",
    })
    await expect(requireCanMutate()).resolves.toMatchObject({ tier: "advanced" })
  })
})
