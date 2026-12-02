import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

vi.mock("@/components/shared/shells/command-search", () => ({
  CommandSearch: () => <div data-testid="command-search" />,
}))
vi.mock("@/components/shared/notification-bell", () => ({
  NotificationBell: () => null,
  NotificationBellPlaceholder: () => null,
}))
vi.mock("@/components/shared/theme-toggle", () => ({ ThemeToggle: () => null }))

import { PortalShell } from "@/components/shared/shells/portal-shell"

function render(portal: "admin" | "facility" | "vendor"): string {
  return renderToStaticMarkup(
    <PortalShell portal={portal} nav={null} userMenu={null}>
      <p>body</p>
    </PortalShell>,
  )
}

describe("PortalShell global search", () => {
  it("is hidden in the admin portal, where tenant-scoped search has nothing to return", () => {
    expect(render("admin")).not.toContain("command-search")
  })

  it("still renders in the tenant portals", () => {
    expect(render("facility")).toContain("command-search")
    expect(render("vendor")).toContain("command-search")
  })
})
