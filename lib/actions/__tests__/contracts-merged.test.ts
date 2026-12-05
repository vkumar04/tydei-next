import { describe, it, expect } from "vitest"
import { mapPendingStatus } from "@/lib/contracts/merged-contract"

describe("mapPendingStatus", () => {
  it("maps submitted → pending", () => {
    expect(mapPendingStatus("submitted")).toBe("pending")
  })
  it("maps approved → active (defensive edge)", () => {
    expect(mapPendingStatus("approved")).toBe("active")
  })
  it("maps rejected → rejected", () => {
    expect(mapPendingStatus("rejected")).toBe("rejected")
  })
  it("maps revision_requested → revision_requested", () => {
    expect(mapPendingStatus("revision_requested")).toBe("revision_requested")
  })
  it("maps draft → null (a vendor draft never reaches the facility)", () => {
    expect(mapPendingStatus("draft")).toBeNull()
  })
  it("maps withdrawn → null (filtered out)", () => {
    expect(mapPendingStatus("withdrawn")).toBeNull()
  })
})
