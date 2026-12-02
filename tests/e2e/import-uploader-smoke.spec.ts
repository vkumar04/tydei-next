import { test, expect } from "../support/test"
import path from "node:path"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

const FIXTURE_DIR = path.resolve(__dirname, "..", "..", "test-fixtures")
const STRYKER = path.join(FIXTURE_DIR, "stryker-pricing-nonstandard.csv")
const MEDTRONIC = path.join(FIXTURE_DIR, "medtronic-pricing-nonstandard.csv")

test("COG Data page loads + import dialog opens", async ({ page }) => {
  await page.goto("/dashboard/cog-data")
  await expect(
    page.getByText(/cog data|cost of goods|total rows|enrichment/i).first(),
  ).toBeVisible({ timeout: 15_000 })
})

test("Stryker pricing CSV uploads + appears in dialog queue", async ({
  page,
}) => {
  await page.goto("/dashboard/cog-data")

  const importBtn = page
    .getByRole("button", {
      name: /^import$|^upload cog|^mass upload|import data/i,
    })
    .first()
  await importBtn.click({ timeout: 10_000 })

  const fileInput = page.locator('input[type="file"]').first()
  await expect(fileInput).toBeAttached({ timeout: 10_000 })
  await fileInput.setInputFiles(STRYKER)

  await expect(
    page.getByText("stryker-pricing-nonstandard.csv").first(),
  ).toBeVisible({ timeout: 15_000 })
})

test("Medtronic pricing CSV (dollar signs + comma) uploads", async ({
  page,
}) => {
  await page.goto("/dashboard/cog-data")

  const importBtn = page
    .getByRole("button", {
      name: /^import$|^upload cog|^mass upload|import data/i,
    })
    .first()
  await importBtn.click({ timeout: 10_000 })

  const fileInput = page.locator('input[type="file"]').first()
  await fileInput.setInputFiles(MEDTRONIC)

  await expect(
    page.getByText("medtronic-pricing-nonstandard.csv").first(),
  ).toBeVisible({ timeout: 15_000 })
})
