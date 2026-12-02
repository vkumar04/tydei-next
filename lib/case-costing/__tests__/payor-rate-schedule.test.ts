import { describe, it, expect, vi, beforeEach } from "vitest"

const { findMany, findFirst } = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { payorContract: { findMany, findFirst } },
}))

import {
  loadPayorContractRateSchedule,
  loadPayorRateSchedule,
} from "../payor-rate-schedule"
import { rateAsOf } from "../cpt-rate-map"

beforeEach(() => {
  findMany.mockReset()
  findFirst.mockReset()
})

describe("loadPayorRateSchedule", () => {
  it("scopes to the facility, keeps expired-by-date contracts, and selects each term", async () => {
    findMany.mockResolvedValue([])
    await loadPayorRateSchedule("fac-1")
    const args = findMany.mock.calls[0]![0]
    expect(args.where).toEqual({
      facilityId: "fac-1",
      status: { in: ["active", "expired"] },
    })
    expect(args.where).not.toHaveProperty("expirationDate")
    expect(args.select).toEqual({
      cptRates: true,
      effectiveDate: true,
      expirationDate: true,
      status: true,
    })
  })

  it("prices a historical case with a contract whose term has ended", async () => {
    findMany.mockResolvedValue([
      {
        status: "active",
        effectiveDate: new Date("2023-01-01"),
        expirationDate: new Date("2023-12-31"),
        cptRates: [{ cptCode: "27447", rate: 9000 }],
      },
    ])
    const schedule = await loadPayorRateSchedule("fac-1")
    expect(rateAsOf(schedule.get("27447"), new Date("2023-05-01"))).toBe(9000)
    expect(rateAsOf(schedule.get("27447"), new Date("2024-05-01"))).toBeUndefined()
  })
})

describe("loadPayorContractRateSchedule", () => {
  it("loads one contract by id inside the caller's facility", async () => {
    findFirst.mockResolvedValue(null)
    expect(await loadPayorContractRateSchedule("fac-1", "pc-9")).toBeNull()
    expect(findFirst.mock.calls[0]![0].where).toEqual({
      id: "pc-9",
      facilityId: "fac-1",
    })
  })

  it("builds a schedule that respects that contract's term", async () => {
    findFirst.mockResolvedValue({
      id: "pc-9",
      payorName: "Aetna",
      payorType: "commercial",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: new Date("2025-01-01"),
      expirationDate: new Date("2025-12-31"),
      cptRates: [{ cptCode: "29881", rate: 1500 }],
    })
    const loaded = await loadPayorContractRateSchedule("fac-1", "pc-9")
    expect(rateAsOf(loaded!.schedule.get("29881"), new Date("2025-06-01"))).toBe(1500)
    expect(rateAsOf(loaded!.schedule.get("29881"), new Date("2026-06-01"))).toBeUndefined()
  })
})
