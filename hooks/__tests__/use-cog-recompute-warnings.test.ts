import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  configs: [] as { onSuccess?: (data: unknown, args: unknown) => void }[],
  warn: vi.fn(),
}))

vi.mock("@/hooks/use-toast-mutation", () => ({
  useToastMutation: (
    _fn: unknown,
    cfg: { onSuccess?: (data: unknown, args: unknown) => void },
  ) => {
    h.configs.push(cfg)
    return cfg
  },
}))
vi.mock("@/hooks/recompute-failures-toast", () => ({ warnRecomputeFailures: h.warn }))
vi.mock("@/lib/actions/cog-records", () => ({
  clearAllCOGRecords: vi.fn(),
  deleteCOGFileByDate: vi.fn(),
  updateCOGRecord: vi.fn(),
}))
vi.mock("@/lib/actions/cog-import", () => ({}))
vi.mock("@/lib/actions/cog-import/backfill", () => ({}))
vi.mock("@/lib/api/post-import", () => ({}))
vi.mock("@/hooks/cog-queries", () => ({ cogQueries: {} }))
vi.mock("sonner", () => ({ toast: {} }))

import {
  useClearAllCOGRecords,
  useDeleteCOGFile,
  useUpdateCOGRecord,
} from "@/hooks/use-cog"

beforeEach(() => {
  h.configs.length = 0
  h.warn.mockClear()
})

const failures = { recomputeFailures: [{ step: "accrual-recompute (c-1)", reason: "lock" }] }

describe("COG mutations surface recompute failures", () => {
  it.each([
    ["COG clear all", useClearAllCOGRecords],
    ["COG file delete", useDeleteCOGFile],
    ["COG record update", useUpdateCOGRecord],
  ] as const)("%s warns with the action's recomputeFailures", (label, hook) => {
    hook()
    const cfg = h.configs[0]
    expect(cfg.onSuccess).toBeTypeOf("function")
    cfg.onSuccess?.(failures, undefined)
    expect(h.warn).toHaveBeenCalledWith(label, failures)
  })
})
