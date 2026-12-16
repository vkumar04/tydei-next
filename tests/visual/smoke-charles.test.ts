import { test, expect, type Locator, type Page } from "@playwright/test"

test.use({ storageState: "tests/visual/.auth/state.json" })

function portalContent(page: Page): Locator {
  return page.locator('[data-slot="sidebar-inset"]')
}

function heroStatValue(page: Page, label: string): Locator {
  return portalContent(page)
    .getByText(label, { exact: true })
    .first()
    .locator("xpath=following-sibling::p[1]")
}

test.describe("Charles bug fixes", () => {
  test("all fixes work end-to-end", async ({ page }) => {
    await page.goto("/dashboard")
    await expect(
      portalContent(page).getByText("Active Contracts", { exact: true }),
    ).toBeVisible({ timeout: 15_000 })
    await expect(
      page.getByRole("heading", { name: /lifetime value across \d+ contracts?/i }),
    ).toBeVisible({ timeout: 15_000 })
    const activeContractsStat = heroStatValue(page, "Active Contracts")
    await expect(activeContractsStat).toHaveText(/^[\d,]+$/, {
      timeout: 15_000,
    })
    const activeContracts = Number(
      (await activeContractsStat.innerText()).replace(/[^\d]/g, ""),
    )
    expect(activeContracts).toBeGreaterThan(0)
    console.log(`[PASS] Dashboard shows ${activeContracts} active contracts`)

    await page.goto("/dashboard/cog-data")
    const importBtn = page.getByRole("button", { name: "Import", exact: true })
    await expect(importBtn).toBeVisible({ timeout: 15_000 })
    await importBtn.click()
    const dialog = page.getByRole("dialog").first()
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    const box = await dialog.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(700)
    console.log(`[PASS] COG import dialog width: ${box?.width}px`)
    await page.keyboard.press("Escape")

    await page.goto("/dashboard/case-costing")
    await expect(
      page.getByRole("heading", { name: /\d+ cases? costed/i }),
    ).toBeVisible({ timeout: 15_000 })
    await expect(
      page.getByRole("button", { name: /Upload Data/i }),
    ).toBeVisible({ timeout: 15_000 })

    await page.goto("/dashboard/analysis/prospective")
    await page
      .getByRole("tab", { name: "Evaluate Proposals", exact: true })
      .click()
    await expect(
      page.getByRole("heading", { name: "Evaluate Vendor Proposals" }),
    ).toBeVisible({ timeout: 20_000 })
    const pricingTab = page.getByRole("tab", { name: "Pricing", exact: true })
    await expect(pricingTab).toBeVisible()
    await expect(pricingTab).not.toHaveAttribute("data-disabled", /.*/)
    await pricingTab.click()
    await expect(
      page.getByText(/Upload pricing file/i).first(),
    ).toBeVisible({ timeout: 15_000 })
    console.log("[PASS] Pricing analysis tab is reachable without a proposal")

    await page.goto("/dashboard/contracts/new")
    await expect(page.getByText("New Contract").first()).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole("tab", { name: /Manual Entry/i }).click()
    await expect(page.getByText("Basic Information").first()).toBeVisible({
      timeout: 15_000,
    })
    console.log("[PASS] New contract Manual Entry tab loads")

    await page.goto("/dashboard/contracts")
    const firstContractLink = page
      .locator("table tbody tr")
      .first()
      .getByRole("link")
      .first()
    await expect(firstContractLink).toBeVisible({ timeout: 20_000 })
    await firstContractLink.click()
    await page.waitForURL(/\/dashboard\/contracts\/[^/]+$/, { timeout: 20_000 })
    await expect(
      page.getByRole("button", { name: "Delete contract", exact: true }),
    ).toBeVisible({ timeout: 15_000 })
    console.log("[PASS] Contract detail shows Delete button")
    await page.getByRole("tab", { name: "Documents", exact: true }).click()
    await expect(
      page.getByRole("tabpanel").getByText("Documents").first(),
    ).toBeVisible({ timeout: 15_000 })
    console.log("[PASS] Contract documents tab loads")
  })
})
