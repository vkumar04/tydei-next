import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { poTabCounts, purchaseOrderListWhere } from "@/lib/purchase-orders/list-where"

describe("PO list tabs follow the hero (s4-po-total-pos / g-fb-po-tab-counts)", () => {
  it("counts every PO except cancelled, split by the header off-contract flag", () => {
    expect(
      poTabCounts([
        { status: "sent", isOffContract: false, count: 3 },
        { status: "completed", isOffContract: false, count: 1 },
        { status: "draft", isOffContract: true, count: 1 },
        { status: "pending", isOffContract: false, count: 0 },
        { status: "cancelled", isOffContract: true, count: 1 },
      ]),
    ).toEqual({ all: 5, onContract: 4, offContract: 1, pending: 0 })
  })

  it("lists the same rows the counts describe, on the server", () => {
    expect(purchaseOrderListWhere("fac-1", {})).toEqual({
      AND: [{ facilityId: "fac-1" }, { status: { not: "cancelled" } }],
    })
    expect(purchaseOrderListWhere("fac-1", { contractScope: "on", vendorId: "v-1" })).toEqual({
      AND: [
        { facilityId: "fac-1" },
        { vendorId: "v-1" },
        { status: { not: "cancelled" } },
        { isOffContract: false },
      ],
    })
    expect(purchaseOrderListWhere("fac-1", { contractScope: "off" })).toEqual({
      AND: [{ facilityId: "fac-1" }, { status: { not: "cancelled" } }, { isOffContract: true }],
    })
  })

  it("shows cancelled POs only when the status filter asks for them", () => {
    expect(purchaseOrderListWhere("fac-1", { status: "cancelled" })).toEqual({
      AND: [{ facilityId: "fac-1" }, { status: "cancelled" }],
    })
  })

  it("the list takes its tab counts from the server, not the loaded page", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/purchase-orders/po-list.tsx"),
      "utf8",
    )
    expect(src).toContain("stats?.tabCounts")
    expect(src).toContain("contractScope: TAB_CONTRACT_SCOPE[tab]")
    expect(src).not.toContain('tab === "on-contract" && po.isOffContract')
  })
})
