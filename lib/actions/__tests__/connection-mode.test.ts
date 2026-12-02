import { describe, it, expect, vi, beforeEach } from "vitest"

const { connectionUpdateManyMock } = vi.hoisted(() => ({
  connectionUpdateManyMock: vi.fn(),
}))

const { requireVendorMock } = vi.hoisted(() => ({
  requireVendorMock: vi.fn(),
}))

const { requireCanMock } = vi.hoisted(() => ({
  requireCanMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    connection: {
      updateMany: connectionUpdateManyMock,
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: requireVendorMock,
}))

vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCan: requireCanMock,
}))

import { setConnectionMode } from "@/lib/actions/connection-mode"

beforeEach(() => {
  vi.clearAllMocks()
})

describe("setConnectionMode — vendor-scoped write, gated (IDOR + Super-only)", () => {
  it("blocks the write when requireCan('settings.manage') throws (non-Super user)", async () => {
    requireCanMock.mockRejectedValue(new Error("read-only"))
    requireVendorMock.mockResolvedValue({ vendor: { id: "vendor-caller" } })

    await expect(setConnectionMode("conn-1", "two_way")).rejects.toThrow()

    expect(requireCanMock).toHaveBeenCalledWith("settings.manage")
    expect(connectionUpdateManyMock).not.toHaveBeenCalled()
  })

  it("scopes the updateMany to the caller's vendorId (NOT a bare { id })", async () => {
    requireCanMock.mockResolvedValue(undefined)
    requireVendorMock.mockResolvedValue({ vendor: { id: "vendor-caller" } })
    connectionUpdateManyMock.mockResolvedValue({ count: 1 })

    await setConnectionMode("conn-1", "one_way")

    expect(connectionUpdateManyMock).toHaveBeenCalledOnce()
    const where = connectionUpdateManyMock.mock.calls[0][0].where as Record<
      string,
      unknown
    >
    expect(where).toEqual({ id: "conn-1", vendorId: "vendor-caller" })
    expect(Object.keys(where)).toContain("vendorId")
  })

  it("throws 'Connection not found' when count === 0 (foreign id, not owned)", async () => {
    requireCanMock.mockResolvedValue(undefined)
    requireVendorMock.mockResolvedValue({ vendor: { id: "vendor-caller" } })
    connectionUpdateManyMock.mockResolvedValue({ count: 0 })

    await expect(
      setConnectionMode("conn-foreign", "two_way"),
    ).rejects.toThrow(/Connection not found/)
  })

  it("returns { id, mode } on a successful scoped update", async () => {
    requireCanMock.mockResolvedValue(undefined)
    requireVendorMock.mockResolvedValue({ vendor: { id: "vendor-caller" } })
    connectionUpdateManyMock.mockResolvedValue({ count: 1 })

    const result = await setConnectionMode("conn-1", "two_way")

    expect(result).toEqual({ id: "conn-1", mode: "two_way" })
    expect(connectionUpdateManyMock.mock.calls[0][0].data).toEqual({
      mode: "two_way",
    })
  })
})
