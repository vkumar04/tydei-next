import { test, expect, type Page } from "@playwright/test"

test.describe("read-only facility user", () => {
  test.use({ storageState: "tests/e2e/.auth/facility-user.json" })

  test("is sent back from the new-contract page", async ({ page }) => {
    await page.goto("/dashboard/contracts/new")
    await expect(page).toHaveURL(/\/dashboard\/contracts$/)
  })

  test("cannot follow the New Contract link", async ({ page }) => {
    await page.goto("/dashboard/contracts")
    const link = page.getByRole("link", { name: "New Contract" })
    await expect(page.locator("fieldset[inert]").filter({ has: link })).toHaveCount(1)
    await link.click({ force: true })
    await expect(page).toHaveURL(/\/dashboard\/contracts$/)
  })

  test("is sent back from a contract's edit page", async ({ page }) => {
    await page.goto("/dashboard/contracts")
    const first = page.locator('table a[href^="/dashboard/contracts/"]').first()
    await expect(first).toBeVisible()
    const href = await first.getAttribute("href")
    await page.goto(`${href}/edit`)
    await expect(page).toHaveURL(new RegExp(`${href}$`))
  })

  test("cannot use a contract's Edit button", async ({ page }) => {
    await page.goto("/dashboard/contracts")
    await page.locator('table a[href^="/dashboard/contracts/"]').first().click()
    await expect(page).toHaveURL(/\/dashboard\/contracts\/[^/]+$/)
    const edit = page.getByRole("button", { name: "Edit Contract" })
    await expect(page.locator("fieldset[inert]").filter({ has: edit })).toHaveCount(1)
  })
})

test.describe("advanced facility user", () => {
  test.use({ storageState: "tests/e2e/.auth/facility-adv.json" })

  test("can open the new-contract page", async ({ page }) => {
    await page.goto("/dashboard/contracts/new")
    await expect(page).toHaveURL(/\/dashboard\/contracts\/new$/)
  })

  test("is sent away from the category alias settings page", async ({ page }) => {
    await page.goto("/dashboard/settings/categories")
    await expect(page).toHaveURL(/\/dashboard$/)
  })
})

test.describe("read-only vendor user", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor-user.json" })

  test("is sent back from the new-contract page", async ({ page }) => {
    await page.goto("/vendor/contracts/new")
    await expect(page).toHaveURL(/\/vendor\/contracts$/)
  })

  test("cannot start a new proposal", async ({ page }) => {
    await page.goto("/vendor/prospective")
    const button = page.getByRole("button", { name: "New Proposal" }).first()
    await expect(button).toBeVisible()
    await expect(page.locator("fieldset[inert]").filter({ has: button }).first()).toBeAttached()
  })
})

async function expectNoUsableControl(page: Page, name: RegExp | string): Promise<void> {
  const controls = page.getByRole("button", { name })
  const count = await controls.count()
  for (let i = 0; i < count; i++) {
    const control = controls.nth(i)
    if (!(await control.isVisible())) continue
    const blocked = await control.evaluate(
      (el) => (el as HTMLButtonElement).disabled || el.closest("fieldset[disabled]") !== null,
    )
    expect(blocked, `"${String(name)}" #${i} is usable by a read-only user`).toBe(true)
  }
}

async function openFirstFacilityContract(page: Page): Promise<void> {
  await page.goto("/dashboard/contracts")
  const first = page.locator('table a[href^="/dashboard/contracts/"]').first()
  await expect(first).toBeVisible({ timeout: 30_000 })
  await first.click()
  await expect(page).toHaveURL(/\/dashboard\/contracts\/[^/]+$/)
}

test.describe("read-only facility user: mutating controls are disabled or absent", () => {
  test.use({ storageState: "tests/e2e/.auth/facility-user.json" })

  test("COG data control bar", async ({ page }) => {
    await page.goto("/dashboard/cog-data")
    await expect(page.getByRole("button", { name: /clear all/i }).first()).toBeAttached({ timeout: 30_000 })
    for (const name of [/clear all/i, /mass upload/i, /match pricing/i, /manual entry/i, /^import/i]) {
      await expectNoUsableControl(page, name)
    }
  })

  test("COG pricing list has no delete", async ({ page }) => {
    await page.goto("/dashboard/cog-data")
    await page.getByRole("tab", { name: "Pricing List" }).click()
    await expect(page.getByRole("button", { name: "Delete pricing row" })).toHaveCount(0)
  })

  test("contract Pricing tab upload and category mapping", async ({ page }) => {
    await openFirstFacilityContract(page)
    await page.getByRole("tab", { name: /^pricing/i }).click()
    await expect(page.getByRole("button", { name: /upload pricing file/i })).toBeAttached({ timeout: 15_000 })
    await expectNoUsableControl(page, /upload pricing file/i)
    await expectNoUsableControl(page, /map categories/i)
  })

  test("renewal alert settings save", async ({ page }) => {
    await page.goto("/dashboard/renewals")
    await page.getByRole("button", { name: /alert settings/i }).click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await expect(page.getByRole("button", { name: /save settings/i })).toBeAttached({ timeout: 15_000 })
    await expectNoUsableControl(page, /save settings/i)
  })

  test("alerts inbox resolve and dismiss", async ({ page }) => {
    await page.goto("/dashboard/alerts")
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 30_000 })
    await expectNoUsableControl(page, /^resolve$/i)
    await expectNoUsableControl(page, /^dismiss$/i)
  })

  test("pending submission review decisions", async ({ page }) => {
    await page.goto("/dashboard/contracts?tab=pending")
    await page.getByRole("tab", { name: /pending/i }).click()
    const review = page.getByRole("button", { name: /review/i }).first()
    const hasPending = await review.isVisible({ timeout: 10_000 }).catch(() => false)
    test.skip(!hasPending, "the seed has no pending submission for this facility")
    await review.click()
    await page.getByRole("tab", { name: /action/i }).click()
    for (const name of [/^approve$/i, /^reject$/i, /request revision/i]) {
      await expectNoUsableControl(page, name)
    }
  })
})

test.describe("read-only vendor user: mutating controls are disabled or absent", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor-user.json" })

  test("deal scorer analyze", async ({ page }) => {
    await page.goto("/vendor/prospective")
    await page.getByRole("tab", { name: /proposals/i }).click()
    const analyze = page.getByRole("button", { name: /analyze deal/i }).first()
    await expect(analyze).toBeAttached({ timeout: 30_000 })
    await expectNoUsableControl(page, /analyze deal/i)
  })

  test("vendor alerts resolve and dismiss", async ({ page }) => {
    await page.goto("/vendor/alerts")
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 30_000 })
    await expectNoUsableControl(page, /^resolve$/i)
    await expectNoUsableControl(page, /^dismiss$/i)
  })

  test("contract DCF link", async ({ page }) => {
    await page.goto("/vendor/contracts")
    const link = page
      .locator('tbody a[href^="/vendor/contracts/"]:not([href*="/pending"]):not([href$="/new"])')
      .first()
    const hasContract = await link.isVisible({ timeout: 30_000 }).catch(() => false)
    test.skip(!hasContract, "this vendor user sees no contract (restricted to divisions with no contracts)")
    await link.click()
    await page.waitForURL(/\/vendor\/contracts\/[^/]+$/, { timeout: 15_000 })
    await page.getByRole("tab", { name: /dcf analysis/i }).click()
    await expect(page.getByRole("button", { name: /link a proposal/i })).toBeAttached({ timeout: 15_000 })
    await expectNoUsableControl(page, /link a proposal/i)
    await expectNoUsableControl(page, /^unlink$/i)
  })
})
