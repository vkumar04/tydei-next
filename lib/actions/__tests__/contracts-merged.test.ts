import { describe, it, expect } from "vitest"
import type { MergedContract } from "@/lib/contracts/merged-contract"

function mapPendingStatus(
  status:
    | "draft"
    | "submitted"
    | "approved"
    | "rejected"
    | "revision_requested"
    | "withdrawn",
): MergedContract["status"] | null {
  switch (status) {
    case "submitted":
      return "pending"
    case "approved":
      return "active"
    case "rejected":
      return "rejected"
    case "revision_requested":
      return "revision_requested"
    case "draft":
      return "draft"
    case "withdrawn":
      return null
  }
}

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
  it("maps draft → draft", () => {
    expect(mapPendingStatus("draft")).toBe("draft")
  })
  it("maps withdrawn → null (filtered out)", () => {
    expect(mapPendingStatus("withdrawn")).toBeNull()
  })
})
