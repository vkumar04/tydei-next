import { test, expect } from "../support/test"

test.describe("bundles page", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("lists the seeded cross-vendor bundle and opens its detail", async ({ page }) => {
    const consoleErrors: string[] = []
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text())
    })
    await page.goto("/dashboard/contracts/bundles")
    await expect(page.getByRole("heading", { name: "Tie-In Bundles" })).toBeVisible()
    await expect(page.getByText(/^Cross-Vendor Tie-Ins \(\d+\)$/)).toHaveCount(0)
    await expect(page.getByText("No bundles yet")).toHaveCount(0)
    await page.getByRole("link", { name: /Smith & Nephew Sports Medicine/ }).first().click()
    await page.waitForURL(/\/dashboard\/contracts\/bundles\/[^/]+$/)
    for (const vendor of ["Stryker", "Smith & Nephew", "Arthrex"]) {
      await expect(page.getByText(vendor, { exact: true }).first()).toBeVisible()
    }
    await expect(page.getByText("Something went wrong")).toHaveCount(0)
    expect(consoleErrors.filter((e) => !/favicon|Download the React DevTools/i.test(e))).toEqual([])
  })
})

test.describe("vendor tie-in bundle memberships", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  test("shows the vendor its own position and never the primary contract", async ({ page }) => {
    await page.goto("/vendor/performance")
    await expect(page.getByText(/^Tie-In Bundle Memberships \(\d+\)$/)).toBeVisible()
    await expect(page.getByText("Cross-vendor bundle at Lighthouse Surgical Center").first()).toBeVisible()
    await expect(page.getByText(/3 member vendors in this bundle/).first()).toBeVisible()
    await expect(page.getByText(/Smith & Nephew|SN-2025-SM/)).toHaveCount(0)
  })
})
