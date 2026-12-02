import { describe, it, expect, vi, beforeEach } from "vitest"

const { connectionFindFirst, vendorFindUnique } = vi.hoisted(() => ({
  connectionFindFirst: vi.fn(),
  vendorFindUnique: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    connection: { findFirst: connectionFindFirst },
    vendor: { findUnique: vendorFindUnique },
  },
}))

import {
  canAutoActivate,
  resolveOperatingMode,
  type ResolvedOperatingMode,
} from "@/lib/connections/operating-mode"

function resolved(
  over: Partial<ResolvedOperatingMode> = {},
): ResolvedOperatingMode {
  return {
    mode: "one_way",
    source: "derived",
    hasConnectionForFacility: false,
    connectionStatus: null,
    autoActivateGranted: false,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  connectionFindFirst.mockResolvedValue(null)
  vendorFindUnique.mockResolvedValue(null)
})

describe("canAutoActivate — the facility grant", () => {
  it("no facility named → true (standalone vendor's OWN contract)", () => {
    expect(canAutoActivate(resolved(), null)).toBe(true)
    expect(canAutoActivate(resolved(), undefined)).toBe(true)
    expect(canAutoActivate(resolved(), "")).toBe(true)
  })

  it("facility WITH an accepted connection AND the grant → true", () => {
    expect(
      canAutoActivate(
        resolved({
          source: "connection",
          hasConnectionForFacility: true,
          connectionStatus: "accepted",
          autoActivateGranted: true,
        }),
        "fac-1",
      ),
    ).toBe(true)
  })

  it("accepted but NOT granted → false (accepting is not blanket approval)", () => {
    expect(
      canAutoActivate(
        resolved({
          source: "connection",
          hasConnectionForFacility: true,
          connectionStatus: "accepted",
          autoActivateGranted: false,
        }),
        "fac-1",
      ),
    ).toBe(false)
  })

  it("the grant alone is not enough — the connection must be accepted", () => {
    expect(
      canAutoActivate(
        resolved({
          source: "connection",
          hasConnectionForFacility: true,
          connectionStatus: "pending",
          autoActivateGranted: true,
        }),
        "fac-1",
      ),
    ).toBe(false)
  })

  it("facility WITHOUT any connection → false (the cross-tenant guard)", () => {
    expect(
      canAutoActivate(
        resolved({ source: "vendorDefault", hasConnectionForFacility: false }),
        "fac-victim",
      ),
    ).toBe(false)
    expect(
      canAutoActivate(
        resolved({ source: "derived", hasConnectionForFacility: false }),
        "fac-victim",
      ),
    ).toBe(false)
  })

  it("facility with a NON-accepted connection → false (self-invite is not consent)", () => {
    for (const status of ["pending", "rejected", "expired"] as const) {
      expect(
        canAutoActivate(
          resolved({
            source: "connection",
            hasConnectionForFacility: true,
            connectionStatus: status,
            autoActivateGranted: true,
          }),
          "fac-1",
        ),
      ).toBe(false)
    }
  })
})

describe("canAutoActivate — mode is NOT the gate", () => {
  it("two_way with the facility's grant still auto-activates", () => {
    expect(
      canAutoActivate(
        resolved({
          mode: "two_way",
          source: "connection",
          hasConnectionForFacility: true,
          connectionStatus: "accepted",
          autoActivateGranted: true,
        }),
        "fac-1",
      ),
    ).toBe(true)
  })

  it("two_way without the grant is still refused", () => {
    expect(
      canAutoActivate(
        resolved({
          mode: "two_way",
          source: "connection",
          hasConnectionForFacility: true,
          connectionStatus: "accepted",
        }),
        "fac-1",
      ),
    ).toBe(false)
  })
})

describe("resolveOperatingMode — precedence", () => {
  it("1. a Connection row for THIS pair wins, and reports its status", async () => {
    connectionFindFirst.mockResolvedValueOnce({
      mode: "one_way",
      status: "accepted",
      autoActivateContracts: true,
    })
    vendorFindUnique.mockResolvedValueOnce({ defaultMode: "two_way" })

    const r = await resolveOperatingMode({
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(r).toEqual({
      mode: "one_way",
      source: "connection",
      hasConnectionForFacility: true,
      connectionStatus: "accepted",
      autoActivateGranted: true,
    })
    expect(connectionFindFirst.mock.calls[0][0].where).toEqual({
      vendorId: "v-1",
      facilityId: "fac-1",
    })
    expect(canAutoActivate(r, "fac-1")).toBe(true)
  })

  it("2. Vendor.defaultMode when there is no pair row — never enough to auto-activate onto a named facility", async () => {
    connectionFindFirst.mockResolvedValueOnce(null)
    vendorFindUnique.mockResolvedValueOnce({ defaultMode: "one_way" })
    connectionFindFirst.mockResolvedValueOnce(null)

    const r = await resolveOperatingMode({
      vendorId: "v-1",
      facilityId: "fac-victim",
    })

    expect(r.mode).toBe("one_way")
    expect(r.source).toBe("vendorDefault")
    expect(r.hasConnectionForFacility).toBe(false)
    expect(r.connectionStatus).toBeNull()
    expect(canAutoActivate(r, "fac-victim")).toBe(false)
    expect(canAutoActivate(r, null)).toBe(true)
  })

  it("3. derived — any accepted two_way connection ⇒ two_way, else one_way", async () => {
    vendorFindUnique.mockResolvedValueOnce({ defaultMode: null })
    connectionFindFirst.mockResolvedValueOnce({ id: "conn-2way" })

    const twoWay = await resolveOperatingMode({ vendorId: "v-1" })
    expect(twoWay).toEqual({
      mode: "two_way",
      source: "derived",
      hasConnectionForFacility: false,
      connectionStatus: null,
      autoActivateGranted: false,
    })
    expect(canAutoActivate(twoWay, null)).toBe(true)

    vi.clearAllMocks()
    connectionFindFirst.mockResolvedValue(null)
    vendorFindUnique.mockResolvedValue({ defaultMode: null })

    const oneWay = await resolveOperatingMode({ vendorId: "v-1" })
    expect(oneWay.mode).toBe("one_way")
    expect(oneWay.source).toBe("derived")
    expect(canAutoActivate(oneWay, null)).toBe(true)
  })

  it("skips the pair lookup entirely when no facility is named", async () => {
    vendorFindUnique.mockResolvedValueOnce({ defaultMode: "one_way" })
    connectionFindFirst.mockResolvedValueOnce(null)

    await resolveOperatingMode({ vendorId: "v-1", facilityId: null })

    expect(connectionFindFirst).toHaveBeenCalledTimes(1)
    expect(connectionFindFirst.mock.calls[0][0].where).toEqual({
      vendorId: "v-1",
      status: "accepted",
      mode: "two_way",
    })
  })
})
