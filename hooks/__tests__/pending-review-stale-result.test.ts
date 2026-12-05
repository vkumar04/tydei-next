import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  invalidate: vi.fn(async () => {}),
  approve: vi.fn(),
  reject: vi.fn(),
  revision: vi.fn(),
}))

vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess, warning: mocks.toastWarning },
}))
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (config: unknown) => config,
}))
vi.mock("@/lib/actions/pending-contracts", () => ({
  createPendingContract: vi.fn(),
  withdrawPendingContract: vi.fn(),
  deletePendingContract: vi.fn(),
  approvePendingContract: mocks.approve,
  rejectPendingContract: mocks.reject,
  requestRevision: mocks.revision,
}))

import {
  useApprovePendingContract,
  useRejectPendingContract,
  useRequestRevision,
} from "@/hooks/use-pending-contracts"
import { queryKeys } from "@/lib/query-keys"
import { STALE_REVIEW_MESSAGE } from "@/lib/contracts/pending-review-result"

type Captured = {
  mutationFn: (input: Record<string, string>) => Promise<unknown>
  onSuccess: (result: unknown) => Promise<void>
}

const STALE = { ok: false, error: STALE_REVIEW_MESSAGE, code: "stale_review" }
const INPUT = { id: "pend-1", reviewedBy: "u-1", notes: "n", submittedAt: "2026-11-01T00:00:00.000Z" }

beforeEach(() => vi.clearAllMocks())

describe("review decision hooks", () => {
  const hooks = [
    ["approve", useApprovePendingContract, mocks.approve, "Contract approved"],
    ["reject", useRejectPendingContract, mocks.reject, "Contract rejected"],
    ["request revision", useRequestRevision, mocks.revision, "Revision requested"],
  ] as const

  for (const [name, useHook, action, successToast] of hooks) {
    it(`${name}: shows the refusal as returned and refreshes the pending list`, async () => {
      const hook = useHook() as unknown as Captured
      action.mockResolvedValue(STALE)
      const result = await hook.mutationFn(INPUT)
      expect(action.mock.calls[0]!.at(-1)).toBe(INPUT.submittedAt)
      await hook.onSuccess(result)
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(STALE_REVIEW_MESSAGE, { duration: 12_000 })
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith({
        queryKey: queryKeys.pendingContracts.all,
      })
    })

    it(`${name}: keeps the success path for an accepted decision`, async () => {
      const hook = useHook() as unknown as Captured
      await hook.onSuccess({ ok: true, data: name === "approve" ? { recomputeFailures: [] } : null })
      expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith(successToast)
      expect(mocks.toastError).not.toHaveBeenCalled()
      expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.pendingContracts.all })
    })
  }
})

describe("approval refused over the tie-in capital link", () => {
  it("shows the returned message instead of a generic error", async () => {
    const hook = useApprovePendingContract() as unknown as Captured
    const message = "The linked capital contract belongs to a different vendor."
    await hook.onSuccess({ ok: false, error: message, code: "tie_in_link" })
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(message, { duration: 12_000 })
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})

describe("review decision refused for the read-only tier", () => {
  const hooks = [
    ["approve", useApprovePendingContract],
    ["reject", useRejectPendingContract],
    ["request revision", useRequestRevision],
  ] as const

  for (const [name, useHook] of hooks) {
    it(`${name}: shows the read-only message and never the success toast`, async () => {
      const hook = useHook() as unknown as Captured
      await hook.onSuccess({ ok: false, error: "Your access is read-only", code: "read_only" })
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("Your access is read-only", { duration: 12_000 })
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
    })
  }
})
