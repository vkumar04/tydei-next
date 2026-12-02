import { test, expect } from "../support/test"
import { type Page } from "@playwright/test"
import { withDb } from "../support/db"
import { readFileSync } from "node:fs"
import path from "node:path"

const FIXTURES = path.resolve(__dirname, "..", "..", "test-fixtures", "golden")
const FACILITY_NAME = "Lighthouse Surgical Center"

async function cleanupGolden() {
  await withDb(async (c) => {
    await c.query(`DELETE FROM cog_record WHERE "vendorItemNo" LIKE 'GLD-%' OR "inventoryNumber" LIKE 'GLD-%'`)
    await c.query(`DELETE FROM pricing_file WHERE "vendorItemNo" LIKE 'GLD-%'`)
  })
}

async function seedPricing(page: Page) {
  const csv = readFileSync(path.join(FIXTURES, "golden-pricing.csv"))
  const res = await page.request.post("/api/import-pricing", {
    multipart: {
      file: { name: "golden-pricing.csv", mimeType: "text/csv", buffer: csv },
      vendorHint: "Stryker",
    },
  })
  expect(res.status(), "pricing setup").toBe(200)
  expect((await res.json()).imported).toBe(5)
}

async function importCogViaWizard(page: Page) {
  await page.goto("/dashboard/cog-data")
  await page.getByRole("button", { name: "Import", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText(/Drop a CSV or Excel file/i)).toBeVisible({ timeout: 15_000 })
  await dialog.locator('input[type="file"]').setInputFiles(path.join(FIXTURES, "golden-cog.csv"))
  await dialog.getByRole("button", { name: "Next" }).click()
  await dialog.getByRole("button", { name: "Next" }).click()
  await dialog.getByRole("button", { name: /Continue to Preview/ }).click()
  await dialog.getByRole("button", { name: /Import \d+ Records?/ }).click()
  await expect(dialog.getByText("Import Complete")).toBeVisible({ timeout: 30_000 })
  return dialog
}

function dollars(text: string | null): number | null {
  if (!text) return null
  const m = text.match(/-?\$[\d,]+/)
  if (!m) return null
  return Number(m[0].replace(/[$,]/g, ""))
}

test.use({ storageState: "tests/e2e/.auth/facility.json" })

test.describe.serial("golden calculations in the UI", () => {
  test.beforeAll(cleanupGolden)
  test.afterAll(cleanupGolden)

  test("COG import wizard reports correct counts", async ({ page }) => {
    await seedPricing(page)
    const dialog = await importCogViaWizard(page)

    await expect(dialog.getByText("Records imported")).toBeVisible()
    const importedCard = dialog
      .locator("div")
      .filter({ hasText: /^Records imported/ })
      .first()
    await expect(importedCard).toContainText("7")
    await expect(importedCard).toContainText("0 skipped")
    await expect(importedCard).toContainText("0 errors")
    await dialog.getByRole("button", { name: "Done" }).click()
  })

  test("COG table renders extendedPrice and recompute enrichment", async ({ page }) => {
    await page.goto("/dashboard/cog-data")
    const search = page.getByPlaceholder(/search description, vendor item, or inventory #/i).first()
    await expect(search).toBeVisible({ timeout: 15_000 })
    await search.fill("GLD-")
    const table = page.locator("table", {
      has: page.getByRole("columnheader", { name: "Extended", exact: true }),
    })
    await expect(table.locator("tr", { hasText: "GLD-001" }).first()).toBeVisible({ timeout: 15_000 })

    const cell = (sku: string, value: string) =>
      table.locator("tr").filter({ hasText: sku }).filter({ hasText: value }).first()

    const extended: Record<string, string> = {
      "GLD-001": "$1,000",
      "GLD-002": "$980",
      "GLD-003": "$1,000",
      "GLD-004": "$300",
      "GLD-005": "$30",
      "GLD-006": "$999",
      "GLD-999": "$150",
    }
    for (const [sku, ext] of Object.entries(extended)) {
      await expect(cell(sku, ext), `${sku} extendedPrice ${ext}`).toBeVisible()
    }

    await expect(cell("GLD-003", "Price Variance")).toBeVisible()
    await expect(cell("GLD-003", "$40"), "GLD-003 contract price").toBeVisible()
    await expect(cell("GLD-003", "-$200"), "GLD-003 savings (40−50)×20").toBeVisible()

    await expect(cell("GLD-004", "Price Variance")).toBeVisible()
    await expect(cell("GLD-004", "$62"), "GLD-004 contract price").toBeVisible()
    await expect(cell("GLD-004", "$10"), "GLD-004 savings (62−60)×5").toBeVisible()

    await expect(cell("GLD-006", "Not Priced")).toBeVisible()
    await expect(cell("GLD-999", "Not Priced")).toBeVisible()
  })

  test("contract performance card renders consistent rebate engine output", async ({ page }) => {
    const contractId = await withDb(async (c) => {
      const { rows } = await c.query(
        `SELECT c.id FROM contract c
           JOIN facility f ON f.id = c."facilityId"
          WHERE f.name = $1 AND c.name ILIKE 'Medtronic Spine%'
          LIMIT 1`,
        [FACILITY_NAME],
      )
      return rows[0]?.id as string | undefined
    })
    expect(contractId, "seeded Medtronic Spine contract").toBeTruthy()

    await page.goto(`/dashboard/contracts/${contractId}`)
    const currentLabel = page.getByText("Rebate at current spend")
    await expect(currentLabel).toBeVisible({ timeout: 15_000 })
    const sibling = (label: ReturnType<Page["getByText"]>) =>
      label.locator("xpath=following-sibling::*[1]").textContent()

    const current = dollars(await sibling(currentLabel))
    const max = dollars(await sibling(page.getByText("Max at top tier")))
    const missed = dollars(await sibling(page.getByText("Missed", { exact: true }).first()))

    expect(current, "rebate at current spend rendered").not.toBeNull()
    expect(max, "max at top tier rendered").not.toBeNull()
    expect(missed, "missed rendered").not.toBeNull()
    expect(current!).toBeGreaterThanOrEqual(0)
    expect(max!).toBeGreaterThanOrEqual(current!)
    expect(Math.abs(missed! - (max! - current!)), "missed = max − current").toBeLessThanOrEqual(1)
  })
})
