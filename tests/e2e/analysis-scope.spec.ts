import { test, expect } from "../support/test"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

test("vendor spend shows avg/mo and honors range + added categories", async ({
  page,
}) => {
  await page.goto("/dashboard/analysis/prospective")
  await expect(
    page.getByRole("heading", { name: "Current State Analysis" }),
  ).toBeVisible({ timeout: 15_000 })

  await expect(page.getByText(/avg .*\/mo/i).first()).toBeVisible({
    timeout: 15_000,
  })

  await page.getByRole("combobox").filter({ hasText: "Last 12 months" }).click()
  await page.getByRole("option", { name: "Last 3 months" }).click()
  await expect(page.getByText(/Annualized from/i).first()).toBeVisible({
    timeout: 15_000,
  })

  await page.getByRole("button", { name: /categor/i }).first().click()
  await page.getByPlaceholder("Add category…").fill("Zz Planning Row")
  await page.getByPlaceholder("Add category…").press("Enter")
  await page.keyboard.press("Escape")
  await expect(
    page.getByRole("cell", { name: "planning row zz" }).first(),
  ).toBeVisible({ timeout: 15_000 })
})
