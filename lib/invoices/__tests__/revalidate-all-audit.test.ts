import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect, vi } from "vitest"

const logAudit = vi.hoisted(() => vi.fn())
vi.mock("@/lib/audit", () => ({ logAudit }))

import {
  INVOICE_REVALIDATED_ALL_ACTION,
  logScriptRevalidateAll,
} from "@/lib/invoices/revalidate-all-audit"

const root = join(__dirname, "..", "..", "..")

describe("revalidate-invoices script audit", () => {
  it("writes the same action, entity and metadata keys as the in-app re-validate all", async () => {
    await logScriptRevalidateAll({
      actorUserId: "u-admin",
      facilityId: "fac-1",
      invoicesProcessed: 7,
      invoicesUpdated: 2,
      failed: 1,
    })
    expect(logAudit).toHaveBeenCalledWith({
      userId: "u-admin",
      action: "invoice.revalidated_all",
      entityType: "invoice",
      metadata: {
        invoicesProcessed: 7,
        invoicesUpdated: 2,
        failed: 1,
        more: false,
        source: "script",
        facilityId: "fac-1",
      },
    })
    const inApp = readFileSync(join(root, "lib/actions/invoices.ts"), "utf8")
    expect(inApp).toContain(`action: "${INVOICE_REVALIDATED_ALL_ACTION}"`)
    expect(inApp).toMatch(/metadata: \{ invoicesProcessed, failed: failures\.length, more: nextCursor !== null \}/)
  })

  it("the script writes it only on --apply, attributed to --actor", () => {
    const script = readFileSync(join(root, "scripts/revalidate-invoices.ts"), "utf8")
    expect(script).toContain("logScriptRevalidateAll(")
    expect(script).toContain('throw new Error("--apply needs --actor <user email>")')
    expect(script).toMatch(/if \(actorUserId\) \{\s+await logScriptRevalidateAll/)
  })

  it("the script writes the audit row before the alert sync, so a sync failure cannot skip it", () => {
    const script = readFileSync(join(root, "scripts/revalidate-invoices.ts"), "utf8")
    expect(script.indexOf("await logScriptRevalidateAll(")).toBeGreaterThan(0)
    expect(script.indexOf("await logScriptRevalidateAll(")).toBeLessThan(
      script.indexOf("await syncPricingErrorAlerts("),
    )
    expect(script).toContain(
      "invoicesProcessed: invoices.length - computeFailures.length - writeFailures",
    )
    expect(script).toContain("invoicesUpdated: written")
  })
})
