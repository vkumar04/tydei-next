import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { Dialog } from "@/components/ui/dialog"
import { TenantDeleteForm } from "@/components/admin/tenant-delete-dialog"
import { healthSystemDeleteBlockedMessage } from "@/lib/admin/health-system-delete"

function render(blockedReason: string | null): string {
  return renderToStaticMarkup(
    <Dialog open>
      <TenantDeleteForm
        noun="health system"
        target={{ id: "hs-1", name: "Lighthouse Health" }}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        isLoading={false}
        blockedReason={blockedReason}
      />
    </Dialog>,
  )
}

describe("health system delete dialog", () => {
  it("shows the facility count and disables Delete when facilities remain", () => {
    const html = render(healthSystemDeleteBlockedMessage("Lighthouse Health", 3))
    expect(html).toContain("3 facilities still belong to it")
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/)
  })

  it("keeps the confirm step for an empty health system", () => {
    const html = render(null)
    expect(html).not.toContain("still belong")
    expect(html).not.toContain('role="alert"')
  })

  it("is wired to the health system's facility count", () => {
    const src = readFileSync(join(process.cwd(), "components/admin/health-system-table.tsx"), "utf8")
    expect(src).toContain("healthSystemDeleteBlockedMessage(deleting.name, deleting.facilities.length)")
  })
})
