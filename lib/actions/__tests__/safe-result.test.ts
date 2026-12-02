import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { z } from "zod"
import { toSafeResult, humanizeActionError } from "@/lib/actions/safe-result"

describe("humanizeActionError", () => {
  it("formats a ZodError as path: message", () => {
    const err = z.object({ name: z.string() }).safeParse({})
    expect(err.success).toBe(false)
    if (err.success) throw new Error("expected !err.success")
    expect(humanizeActionError(err.error)).toMatch(/name:/)
  })

  it("returns the real Error.message (the value Next.js would otherwise redact)", () => {
    expect(humanizeActionError(new Error("carve out overflow"))).toBe(
      "carve out overflow",
    )
  })

  it("hides a Prisma error's raw message behind the action label and code", () => {
    const err = Object.assign(new Error("Invalid `prisma.contract.update()` invocation: raw SQL detail"), {
      name: "PrismaClientKnownRequestError",
      code: "P2002",
    })
    expect(humanizeActionError(err, "updateContract")).toBe(
      "updateContract failed: database error (P2002)",
    )
  })

  it("names a missing record for P2025 instead of a generic database error", () => {
    const err = Object.assign(new Error("No record was found for an update."), {
      name: "PrismaClientKnownRequestError",
      code: "P2025",
    })
    expect(humanizeActionError(err, "updateRebate")).toBe("updateRebate failed: record not found")
  })

  it("names the Prisma error class when there is no code", () => {
    const err = Object.assign(new Error("Argument `name` is missing."), {
      name: "PrismaClientValidationError",
    })
    expect(humanizeActionError(err)).toBe("action failed: database error (PrismaClientValidationError)")
  })

  it("falls back to a string for non-Error throws", () => {
    expect(humanizeActionError("boom")).toBe("boom")
    expect(humanizeActionError(undefined)).toBe("Unknown error")
  })
})

describe("toSafeResult", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns { ok: true, data } on success", async () => {
    const res = await toSafeResult("op", {}, async () => ({ imported: 3 }))
    expect(res).toEqual({ ok: true, data: { imported: 3 } })
  })

  it("returns { ok: false, error } instead of throwing — the redaction fix", async () => {
    const res = await toSafeResult("op", { contractId: "c1" }, async () => {
      throw new Error("the real reason")
    })
    expect(res.ok).toBe(false)
    if (res.ok) throw new Error("expected !res.ok")
    expect(res.error).toBe("the real reason")
  })

  it("surfaces a Prisma-style error code when present", async () => {
    const res = await toSafeResult("op", {}, async () => {
      const e = new Error("Unique constraint failed") as Error & { code?: string }
      e.code = "P2002"
      throw e
    })
    expect(res.ok).toBe(false)
    if (res.ok) throw new Error("expected !res.ok")
    expect(res.code).toBe("P2002")
  })

  it("labels a Prisma failure with the operation instead of returning its raw message", async () => {
    const res = await toSafeResult("importContractPricing", {}, async () => {
      throw Object.assign(new Error("Unique constraint failed on the fields: (`sku`)"), {
        name: "PrismaClientKnownRequestError",
        code: "P2002",
      })
    })
    expect(res).toEqual({
      ok: false,
      error: "importContractPricing failed: database error (P2002)",
      code: "P2002",
    })
  })

  it("keeps the P2025 code beside the record-not-found message", async () => {
    const res = await toSafeResult("deleteRebate", {}, async () => {
      throw Object.assign(new Error("Record to delete does not exist."), {
        name: "PrismaClientKnownRequestError",
        code: "P2025",
      })
    })
    expect(res).toEqual({
      ok: false,
      error: "deleteRebate failed: record not found",
      code: "P2025",
    })
  })

  it("logs the failure with its label + context for production debugging", async () => {
    const spy = vi.spyOn(console, "error")
    await toSafeResult("importContractPricing", { contractId: "c9" }, async () => {
      throw new Error("x")
    })
    expect(spy).toHaveBeenCalledWith(
      "[importContractPricing]",
      expect.any(Error),
      { contractId: "c9" },
    )
  })
})
