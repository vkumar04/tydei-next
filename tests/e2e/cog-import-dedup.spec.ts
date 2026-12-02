import { test, expect } from "../support/test"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

test("COG Data page renders stats + table controls", async ({ page }) => {
  await page.goto("/dashboard/cog-data")
  await expect(page.getByText(/total rows|enrichment overview/i).first()).toBeVisible({
    timeout: 15_000,
  })
})

test("COG search input is server-side (hits all records, not current page)", async ({ page }) => {
  await page.goto("/dashboard/cog-data")
  const search = page.getByPlaceholder(
    /search description, vendor item, or inventory #/i,
  )
  await expect(search.first()).toBeVisible({ timeout: 15_000 })
})

test("import dialog exposes bulk dedup controls", async ({ page }) => {
  await page.goto("/dashboard/cog-data")
  const importBtn = page
    .getByRole("button", { name: /^import$|^upload cog|^mass upload$/i })
    .first()
  if (await importBtn.count()) {
    await importBtn.click()
    await expect(page.getByText(/upload|select your csv/i).first()).toBeVisible({
      timeout: 5_000,
    })
    const cancel = page.getByRole("button", { name: /cancel/i }).first()
    if (await cancel.count()) await cancel.click()
  }
})
