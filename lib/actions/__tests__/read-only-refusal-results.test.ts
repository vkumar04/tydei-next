import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  requireCanMutate: vi.fn(),
  upsert: vi.fn(),
  recompute: vi.fn(),
  refreshMetrics: vi.fn(),
  findUnique: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    renewalAlertSettings: { upsert: mocks.upsert, findUnique: vi.fn() },
    contract: { findUnique: mocks.findUnique },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: mocks.requireCanMutate }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
  invalidateFacilitiesAnalytics: vi.fn(async () => {}),
}))
vi.mock("@/lib/contracts/refresh-contract-metrics", () => ({
  refreshContractMetricsWithFacility: mocks.refreshMetrics,
}))
vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: mocks.recompute,
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { saveRenewalAlertSettings } from "@/lib/actions/renewals/alert-settings"
import { recomputeEarnedRebatesFromButton } from "@/lib/actions/contracts/recompute-accrual"
import { AccessDeniedError } from "@/lib/auth/access-error"

const READ_ONLY = { ok: false, error: "Your access is read-only", code: "read_only" }
const SETTINGS = {
  renewalReminderDaysBefore: [90],
  expirationAlertDays: 30,
  includeUnderperformingContracts: true,
  includeOverperformingContracts: false,
  notifyChannels: ["email" as const],
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireCanMutate.mockRejectedValue(new AccessDeniedError("Your access is read-only"))
})

describe("read-only refusals are returned, not thrown", () => {
  it("saveRenewalAlertSettings", async () => {
    await expect(saveRenewalAlertSettings(SETTINGS)).resolves.toEqual(READ_ONLY)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it("the Recompute Earned Rebates button", async () => {
    await expect(recomputeEarnedRebatesFromButton("c-1", { trigger: "recompute_button" })).resolves.toEqual(READ_ONLY)
    expect(mocks.recompute).not.toHaveBeenCalled()
    expect(mocks.refreshMetrics).not.toHaveBeenCalled()
  })

  it("still throws an unexpected gate failure", async () => {
    mocks.requireCanMutate.mockRejectedValue(new Error("db down"))
    await expect(saveRenewalAlertSettings(SETTINGS)).rejects.toThrow("db down")
    await expect(recomputeEarnedRebatesFromButton("c-1", { trigger: "recompute_button" })).rejects.toThrow("db down")
  })
})

describe("allowed callers get the result", () => {
  beforeEach(() => {
    mocks.requireCanMutate.mockResolvedValue({ tier: "admin", side: "facility" })
  })

  it("saveRenewalAlertSettings wraps the saved row", async () => {
    const now = new Date("2026-12-01T00:00:00.000Z")
    mocks.upsert.mockResolvedValue({
      id: "s-1",
      userId: "user-1",
      renewalReminderDaysBefore: [90],
      expirationAlertDays: 30,
      includeUnderperformingContracts: true,
      includeOverperformingContracts: false,
      notifyChannels: ["email"],
      createdAt: now,
      updatedAt: now,
    })
    const result = await saveRenewalAlertSettings(SETTINGS)
    expect(result).toMatchObject({ ok: true, data: { expirationAlertDays: 30 } })
  })

  it("the button returns the recompute result", async () => {
    mocks.recompute.mockResolvedValue({ inserted: 2, deleted: 1, sumEarned: 100 })
    mocks.findUnique.mockResolvedValue(null)
    await expect(recomputeEarnedRebatesFromButton("c-1", { trigger: "recompute_button" })).resolves.toEqual({
      ok: true,
      data: { inserted: 2, deleted: 1, sumEarned: 100 },
    })
  })
})
