import { test, expect } from "../support/test"
import type { Page } from "@playwright/test"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

const TOGGLES = [
  { name: "Multi-facility contract", dependent: "Additional facilities" },
  { name: "Grouped contract", dependent: "Additional vendors in this group" },
] as const

async function expectToggleRoundTrip(
  page: Page,
  toggleName: string,
  dependentLabel: string,
) {
  const toggle = page.getByRole("switch", { name: toggleName, exact: true })
  const dependent = page.getByText(dependentLabel, { exact: true })
  await expect(toggle).toBeVisible({ timeout: 15_000 })

  if ((await toggle.getAttribute("aria-checked")) === "true") {
    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-checked", "false")
    await expect(dependent).toBeHidden()
  }

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-checked", "true")
  await expect(dependent).toBeVisible()

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-checked", "false")
  await expect(dependent).toBeHidden()

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-checked", "true")
  await expect(dependent).toBeVisible()

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-checked", "false")
  await expect(dependent).toBeHidden()
}

test.describe("contract form switches hide their dependent section when turned off", () => {
  test("new contract form", async ({ page }) => {
    await page.goto("/dashboard/contracts/new")
    for (const { name, dependent } of TOGGLES) {
      await expectToggleRoundTrip(page, name, dependent)
    }
  })

  test("edit contract form", async ({ page }) => {
    await page.goto("/dashboard/contracts")
    const firstContractLink = page
      .locator("table tbody tr")
      .first()
      .locator('a[href^="/dashboard/contracts/"]')
      .first()
    await expect(firstContractLink).toBeVisible({ timeout: 15_000 })
    const href = await firstContractLink.getAttribute("href")
    expect(href).toMatch(/^\/dashboard\/contracts\/[^/]+$/)

    await page.goto(`${href}/edit`)
    await expect(
      page.getByRole("heading", { name: "Edit Contract" }),
    ).toBeVisible({ timeout: 15_000 })
    for (const { name, dependent } of TOGGLES) {
      await expectToggleRoundTrip(page, name, dependent)
    }
  })
})
