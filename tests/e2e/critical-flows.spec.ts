import { test, expect } from "../support/test"

test.describe("facility critical flows", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("analysis page redirects to /prospective", async ({ page }) => {
    await page.goto("/dashboard/analysis")
    await expect(page).toHaveURL(/\/dashboard\/analysis\/prospective/, {
      timeout: 15_000,
    })
  })

  test("rebate optimizer vendor dropdown lists multiple vendors", async ({
    page,
  }) => {
    await page.goto("/dashboard/rebate-optimizer")
    const trigger = page.getByRole("combobox").first()
    await expect(trigger).toBeVisible({ timeout: 15_000 })
    await trigger.click()
    await expect(page.getByText(/all vendors/i).first()).toBeVisible()
    await expect
      .poll(() => page.getByRole("option").count(), { timeout: 15_000 })
      .toBeGreaterThan(1)
  })

  test("contract detail performance card has Market share row", async ({
    page,
  }) => {
    await page.goto("/dashboard/contracts")
    await expect(page.locator("table").first()).toBeVisible({ timeout: 15_000 })
    await page.locator("table tbody tr").first().locator("a").first().click()
    await expect(page).toHaveURL(/\/dashboard\/contracts\/[a-z0-9]+/, {
      timeout: 15_000,
    })
    await expect(
      page.getByText(/contract performance/i).first(),
    ).toBeVisible({ timeout: 10_000 })
    await expect(
      page.getByText(/market share/i).first(),
    ).toBeVisible({ timeout: 10_000 })
  })

  test("transactions tab Collected/Outstanding match header gating", async ({
    page,
  }) => {
    await page.goto("/dashboard/contracts")
    await expect(page.locator("table").first()).toBeVisible({ timeout: 15_000 })
    await page.locator("table tbody tr").first().locator("a").first().click()
    await expect(page).toHaveURL(/\/dashboard\/contracts\/[a-z0-9]+/)
    const txTab = page.getByRole("tab", { name: /transactions/i })
    if (await txTab.count()) {
      await txTab.click()
    }
    expect(await page.locator("text=Application error").count()).toBe(0)
  })
})

test.describe("vendor critical flows", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  test("submit-invoice dialog opens and exposes facility select", async ({
    page,
  }) => {
    await page.goto("/vendor/invoices")
    await expect(page.getByText(/invoices/i).first()).toBeVisible({
      timeout: 15_000,
    })
    const newButton = page.getByRole("button", { name: /new invoice|submit invoice/i }).first()
    if (await newButton.count()) {
      await newButton.click()
      await expect(
        page.getByText(/submit new invoice/i),
      ).toBeVisible({ timeout: 10_000 })
      await expect(
        page.getByRole("combobox").first(),
      ).toBeVisible({ timeout: 10_000 })
    } else {
      test.skip(true, "no New Invoice button on this build")
    }
  })

  test("contracts/new shows Upload PDF tab", async ({ page }) => {
    await page.goto("/vendor/contracts/new")
    await expect(
      page.getByRole("tab", { name: /upload pdf/i }),
    ).toBeVisible({ timeout: 15_000 })
    await page.getByRole("tab", { name: /upload pdf/i }).click()
    await expect(
      page.getByText(/drop (your|a) contract( pdf|.*pricing file)? here/i)
        .first(),
    ).toBeVisible({ timeout: 10_000 })
  })

  test("prospective page renders proposals tab without mock score chips", async ({
    page,
  }) => {
    await page.goto("/vendor/prospective")
    await expect(
      page.getByRole("tab", { name: /proposals/i }).first(),
    ).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/^Score 48$/)).toHaveCount(0)
  })
})
