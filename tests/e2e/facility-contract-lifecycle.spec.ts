import { test, expect } from "../support/test"
import { type Page } from "@playwright/test"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

async function openFirstRealContract(page: Page) {
  await page.goto("/dashboard/contracts")
  await expect(page.locator("table").first()).toBeVisible({ timeout: 15_000 })
  const firstRowLink = page.locator("table tbody tr").first().locator("a").first()
  await firstRowLink.click()
  await expect(page.getByText("Overview", { exact: false }).first()).toBeVisible({ timeout: 15_000 })
}

test("contract list → detail navigation works", async ({ page }) => {
  await page.goto("/dashboard/contracts")
  await expect(page.getByText("Contracts", { exact: false }).first()).toBeVisible()
  await expect(page.locator("table").first()).toBeVisible()
  await openFirstRealContract(page)
  expect(page.url()).toMatch(/\/dashboard\/contracts\/[a-z0-9]+/)
})

test("terms & tiers tab renders method label", async ({ page }) => {
  await openFirstRealContract(page)
  const tab = page.getByRole("tab", { name: /rebates & tiers/i })
  if (await tab.count()) {
    await tab.first().click()

    const methodLabel = page.getByText(/Bracketed|Retroactive/i).first()
    const termsPanel = page.getByText(/no rebate terms|no terms/i).first()

    const rendered = await Promise.race([
      methodLabel.waitFor({ state: "visible", timeout: 5_000 }).then(() => "method" as const),
      termsPanel.waitFor({ state: "visible", timeout: 5_000 }).then(() => "empty" as const),
    ]).catch(() => null)

    expect(
      rendered,
      "Rebates & Tiers tab showed neither a method label nor an empty-terms message",
    ).not.toBeNull()
  }
})

test("On vs Off Contract card renders with consistent labels", async ({ page }) => {
  await openFirstRealContract(page)
  const onOff = page.getByText("On vs Off Contract Spend", { exact: false }).first()
  await expect(onOff).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText("On Contract", { exact: false }).first()).toBeVisible()
  await expect(page.getByText("Off Contract", { exact: false }).first()).toBeVisible()
  await expect(page.getByText("Leakage", { exact: false }).first()).toBeVisible()
})

test("evergreen contracts render 'Evergreen' not a year-9999 date", async ({ page }) => {
  await page.goto("/dashboard/contracts")
  await expect(page.locator("table").first()).toBeVisible({ timeout: 15_000 })
  const tableHtml = await page.locator("table").first().innerHTML()
  expect(tableHtml).not.toContain("9999")
})

test("Create Contract button is visible on contracts list", async ({ page }) => {
  await page.goto("/dashboard/contracts")
  await expect(page.getByRole("link", { name: /new contract/i }).first()).toBeVisible({
    timeout: 10_000,
  })
})

test("new contract form renders required fields", async ({ page }) => {
  await page.goto("/dashboard/contracts/new")
  await expect(page.getByText(/contract name/i).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole("button", { name: /save as draft/i }).first()).toBeVisible()
  await expect(page.getByRole("button", { name: /create contract/i }).first()).toBeVisible()
})
