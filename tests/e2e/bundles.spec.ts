import { test, expect } from "../support/test"

test.describe("bundles page", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("lists the facility's cross-vendor tie-ins with the optimizer's card", async ({ page }) => {
    const consoleErrors: string[] = []
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text())
    })
    await page.goto("/dashboard/contracts/bundles")
    await expect(page.getByRole("heading", { name: "Tie-In Bundles" })).toBeVisible()
    await expect(page.getByText(/^Cross-Vendor Tie-Ins \(\d+\)$/)).toBeVisible()
    await expect(page.getByRole("heading", { name: "Lighthouse Ortho Bundle 2026" })).toBeVisible()
    await expect(page.getByText(/Bonus locked|All compliant — bonus unlocked/).first()).toBeVisible()
    await expect(page.getByText("No bundles yet")).toHaveCount(0)
    await expect(page.getByText(/set up separately and not listed here/)).toHaveCount(0)
    await expect(page.getByText("Something went wrong")).toHaveCount(0)
    expect(consoleErrors.filter((e) => !/favicon|Download the React DevTools/i.test(e))).toEqual([])
  })
})
