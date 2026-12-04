import { describe, it, expect, vi } from "vitest"
import { UserFacingError } from "@/lib/action-result"

const { divisionFindFirst } = vi.hoisted(() => ({ divisionFindFirst: vi.fn() }))
vi.mock("@/lib/db", () => ({ prisma: { vendorDivision: { findFirst: divisionFindFirst } } }))

import {
  assertVendorArtifactEditable,
  datasetUsableInDivision,
  isVendorArtifactEditable,
  isVendorArtifactVisible,
  pickArtifactWriteDivision,
  pickVisibleArtifactPerFacilityKey,
  resolveArtifactWriteDivision,
  ALL_DIVISIONS_LABEL,
  vendorArtifactDivisionLabel,
  vendorArtifactLockKey,
  vendorArtifactVisibleWhere,
} from "@/lib/divisions/vendor-artifact-scope"
import { prisma } from "@/lib/db"

describe("vendorArtifactVisibleWhere", () => {
  it("unrestricted callers read every row of their vendor", () => {
    expect(vendorArtifactVisibleWhere("v-1", undefined)).toEqual({ vendorId: "v-1" })
  })

  it("restricted callers read vendor-wide rows plus their own divisions, nested under AND", () => {
    expect(vendorArtifactVisibleWhere("v-1", ["d-a"])).toEqual({
      vendorId: "v-1",
      AND: [{ OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: ["d-a"] } }] }],
    })
  })

  it("a restricted caller with no divisions still reads vendor-wide rows only", () => {
    expect(vendorArtifactVisibleWhere("v-1", [])).toEqual({
      vendorId: "v-1",
      AND: [{ OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: [] } }] }],
    })
  })
})

describe("visibility and edit rights", () => {
  it("division-B users neither see nor edit division-A rows", () => {
    expect(isVendorArtifactVisible(["d-b"], "d-a")).toBe(false)
    expect(isVendorArtifactEditable(["d-b"], "d-a")).toBe(false)
  })

  it("legacy vendor-wide rows are readable by all and editable only by unrestricted users", () => {
    expect(isVendorArtifactVisible(["d-b"], null)).toBe(true)
    expect(isVendorArtifactEditable(["d-b"], null)).toBe(false)
    expect(isVendorArtifactEditable(undefined, null)).toBe(true)
    expect(() => assertVendorArtifactEditable(["d-b"], null)).toThrow(UserFacingError)
  })

  it("unrestricted users see and edit every division's rows", () => {
    expect(isVendorArtifactVisible(undefined, "d-a")).toBe(true)
    expect(isVendorArtifactEditable(undefined, "d-a")).toBe(true)
  })
})

describe("datasetUsableInDivision", () => {
  it("a division-B dataset cannot back a division-A or vendor-wide proposal", () => {
    expect(datasetUsableInDivision("d-b", "d-a")).toBe(false)
    expect(datasetUsableInDivision("d-b", null)).toBe(false)
  })

  it("vendor-wide datasets back any proposal; a division's own dataset backs its proposals", () => {
    expect(datasetUsableInDivision(null, "d-a")).toBe(true)
    expect(datasetUsableInDivision(null, null)).toBe(true)
    expect(datasetUsableInDivision("d-a", "d-a")).toBe(true)
  })
})

describe("pickVisibleArtifactPerFacilityKey", () => {
  const at = (iso: string) => new Date(iso)
  const rows = [
    { id: "shared", facilityKey: "facility:f1", vendorDivisionId: null, updatedAt: at("2026-12-01") },
    { id: "own-a", facilityKey: "facility:f1", vendorDivisionId: "d-a", updatedAt: at("2026-11-01") },
    { id: "other-b", facilityKey: "facility:f1", vendorDivisionId: "d-b", updatedAt: at("2026-12-03") },
    { id: "only-b", facilityKey: "facility:f2", vendorDivisionId: "d-b", updatedAt: at("2026-12-03") },
    { id: "only-shared", facilityKey: "adhoc:x", vendorDivisionId: null, updatedAt: at("2026-10-01") },
  ]

  it("the caller's own-division row wins over the vendor-wide row, one row per facility", () => {
    expect(pickVisibleArtifactPerFacilityKey(rows, ["d-a"]).map((r) => r.id)).toEqual(["own-a", "only-shared"])
  })

  it("restricted callers never get another division's row", () => {
    expect(pickVisibleArtifactPerFacilityKey(rows, ["d-c"]).map((r) => r.id)).toEqual(["shared", "only-shared"])
  })

  it("unrestricted callers get every row, the vendor-wide row first within each facility, then newest", () => {
    expect(pickVisibleArtifactPerFacilityKey(rows, undefined).map((r) => r.id)).toEqual([
      "shared",
      "other-b",
      "own-a",
      "only-b",
      "only-shared",
    ])
  })

  it("a restricted caller in several divisions gets every visible row, own newest first, then shared", () => {
    const more = [
      ...rows,
      { id: "own-c-new", facilityKey: "facility:f1", vendorDivisionId: "d-c", updatedAt: at("2026-12-02") },
    ]
    expect(pickVisibleArtifactPerFacilityKey(more, ["d-a", "d-c"]).map((r) => r.id)).toEqual([
      "own-c-new",
      "own-a",
      "shared",
      "only-shared",
    ])
  })

  it("a single-division caller keeps one row per facility, own over shared", () => {
    expect(pickVisibleArtifactPerFacilityKey(rows, ["d-b"]).map((r) => r.id)).toEqual([
      "other-b",
      "only-b",
      "only-shared",
    ])
  })

  it("unrestricted callers never lose a division row to a competing row on the same key", () => {
    const picked = pickVisibleArtifactPerFacilityKey(rows, undefined)
    expect(picked).toHaveLength(rows.length)
    expect(new Set(picked.map((r) => r.id))).toEqual(new Set(rows.map((r) => r.id)))
  })
})

describe("write division", () => {
  it("one membership is used automatically", () => {
    expect(pickArtifactWriteDivision(["d-a"], undefined)).toEqual({ kind: "resolved", divisionId: "d-a" })
  })

  it("several memberships require a choice and refuse a division the caller is not in", () => {
    expect(() => pickArtifactWriteDivision(["d-a", "d-b"], null)).toThrow(/Choose which of your divisions/)
    expect(() => pickArtifactWriteDivision(["d-a", "d-b"], "d-c")).toThrow(/not a member/)
    expect(pickArtifactWriteDivision(["d-a", "d-b"], "d-b")).toEqual({ kind: "resolved", divisionId: "d-b" })
  })

  it("a restricted caller with no division cannot write (vendor-wide rows are unrestricted-only)", () => {
    expect(() => pickArtifactWriteDivision([], null)).toThrow(UserFacingError)
  })

  it("unrestricted callers may leave it vendor-wide or pick a division of their own vendor", async () => {
    expect(pickArtifactWriteDivision(undefined, null)).toEqual({ kind: "resolved", divisionId: null })
    divisionFindFirst.mockResolvedValueOnce({ id: "d-a" })
    await expect(resolveArtifactWriteDivision(prisma, "v-1", undefined, "d-a")).resolves.toBe("d-a")
    expect(divisionFindFirst).toHaveBeenCalledWith({ where: { id: "d-a", vendorId: "v-1" }, select: { id: true } })
    divisionFindFirst.mockResolvedValueOnce(null)
    await expect(resolveArtifactWriteDivision(prisma, "v-1", undefined, "d-other")).rejects.toThrow(UserFacingError)
  })

  it("refusals carry fixed text only", () => {
    expect(() => pickArtifactWriteDivision(["d-a", "d-b"], "d-zzz")).toThrow(UserFacingError)
    expect(() => pickArtifactWriteDivision(["d-a", "d-b"], "d-zzz")).toThrow(
      /^You are not a member of the selected division$/,
    )
  })
})

describe("vendorArtifactLockKey", () => {
  it("keys the lock per table, vendor, division and facility", () => {
    expect(vendorArtifactLockKey("proforma_statement", "v-1", null, "facility:f1")).toBe(
      "proforma_statement:v-1::facility:f1",
    )
    expect(vendorArtifactLockKey("proforma_statement", "v-1", "d-a", "facility:f1")).not.toBe(
      vendorArtifactLockKey("payor_volume_dataset", "v-1", "d-a", "facility:f1"),
    )
  })
})

describe("vendorArtifactDivisionLabel", () => {
  it("labels a division row with its division and a vendor-wide row as All divisions", () => {
    expect(vendorArtifactDivisionLabel({ name: "Joint Replacement" })).toBe("Joint Replacement")
    expect(vendorArtifactDivisionLabel(null)).toBe(ALL_DIVISIONS_LABEL)
    expect(ALL_DIVISIONS_LABEL).toBe("All divisions")
  })
})
