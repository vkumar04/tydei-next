import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  pendingFindUniqueOrThrow: vi.fn(),
  pendingUpdateMany: vi.fn(),
  requireCanMutate: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    pendingContract: {
      findUniqueOrThrow: mocks.pendingFindUniqueOrThrow,
      updateMany: mocks.pendingUpdateMany,
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(),
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "fac-user-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: mocks.requireCanMutate }))
vi.mock("@/lib/actions/notifications", () => ({
  notifyFacilityOfPendingContract: vi.fn(async () => ({ sent: 0 })),
  notifyVendorOfPendingDecision: vi.fn(async () => ({ sent: 0 })),
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
  invalidateVendorAnalytics: vi.fn(async () => {}),
  invalidateFacilityAnalytics: vi.fn(async () => {}),
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))

import {
  approvePendingContract,
  rejectPendingContract,
  requestRevision,
} from "@/lib/actions/pending-contracts"
import { AccessDeniedError } from "@/lib/auth/access-error"

const SUBMITTED_AT = "2026-11-01T00:00:00.000Z"
const READ_ONLY = { ok: false, error: "Your access is read-only", code: "read_only" }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireCanMutate.mockRejectedValue(new AccessDeniedError("Your access is read-only"))
})

describe("review decisions return the read-only refusal", () => {
  it("approve", async () => {
    await expect(approvePendingContract("pend-1", undefined, SUBMITTED_AT)).resolves.toEqual(READ_ONLY)
    expect(mocks.pendingFindUniqueOrThrow).not.toHaveBeenCalled()
  })

  it("reject", async () => {
    await expect(rejectPendingContract("pend-1", "u", "n", SUBMITTED_AT)).resolves.toEqual(READ_ONLY)
    expect(mocks.pendingUpdateMany).not.toHaveBeenCalled()
  })

  it("request revision", async () => {
    await expect(requestRevision("pend-1", "u", "n", SUBMITTED_AT)).resolves.toEqual(READ_ONLY)
    expect(mocks.pendingUpdateMany).not.toHaveBeenCalled()
  })

  it("still throws an unexpected gate failure", async () => {
    mocks.requireCanMutate.mockRejectedValue(new Error("db down"))
    await expect(approvePendingContract("pend-1", undefined, SUBMITTED_AT)).rejects.toThrow("db down")
  })
})
