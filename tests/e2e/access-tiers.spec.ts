import { test, expect, type Locator, type Page } from "@playwright/test"
import { facilityIdByName, vendorIdForUser, withDb } from "../support/db"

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

const RO_RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const RO_FACILITY_ALERT_ID = `e2e-read-only-facility-alert-${RO_RUN}`
const RO_VENDOR_ALERT_ID = `e2e-read-only-vendor-alert-${RO_RUN}`
const RO_PENDING_ID = `e2e-read-only-pending-review-${RO_RUN}`
const RO_FACILITY_ALERT_TITLE = `E2E read-only facility alert ${RO_RUN}`
const RO_VENDOR_ALERT_TITLE = `E2E read-only vendor alert ${RO_RUN}`
const RO_PENDING_NAME = `E2E read-only pending review ${RO_RUN}`

async function seedReadOnlyRows(): Promise<void> {
  const facilityId = await facilityIdByName()
  const vendorId = await vendorIdForUser()
  await withDb(async (c) => {
    await c.query(
      `insert into alert (id, "portalType", "alertType", title, description, severity, status, "facilityId", metadata)
       values ($1, 'facility', 'compliance', $2, 'Seeded by access-tiers.spec.ts', 'medium', 'new_alert', $3, '{}')`,
      [RO_FACILITY_ALERT_ID, RO_FACILITY_ALERT_TITLE, facilityId],
    )
    await c.query(
      `insert into alert (id, "portalType", "alertType", title, description, severity, status, "vendorId", metadata)
       values ($1, 'vendor', 'compliance', $2, 'Seeded by access-tiers.spec.ts', 'medium', 'new_alert', $3, '{}')`,
      [RO_VENDOR_ALERT_ID, RO_VENDOR_ALERT_TITLE, vendorId],
    )
    await c.query(
      `insert into pending_contract (id, "vendorId", "vendorName", "facilityId", "facilityName", "contractName", status, "submittedAt")
       select $1, v.id, v.name, f.id, f.name, $2, 'submitted', now() from vendor v, facility f where v.id = $3 and f.id = $4`,
      [RO_PENDING_ID, RO_PENDING_NAME, vendorId, facilityId],
    )
  })
}

async function removeReadOnlyRows(): Promise<void> {
  await withDb(async (c) => {
    await c.query(`delete from alert where id = any($1)`, [[RO_FACILITY_ALERT_ID, RO_VENDOR_ALERT_ID]])
    await c.query(`delete from pending_contract where id = $1`, [RO_PENDING_ID])
  })
}

async function expectNoUsableControl(page: Page, name: RegExp | string): Promise<void> {
  const controls = page.getByRole("button", { name })
  await expect(controls.first(), `"${String(name)}" should render (disabled) for a read-only user`).toBeAttached({
    timeout: 15_000,
  })
  const count = await controls.count()
  let visible = 0
  for (let i = 0; i < count; i++) {
    const control = controls.nth(i)
    if (!(await control.isVisible())) continue
    visible += 1
    const blocked = await control.evaluate(
      (el) => (el as HTMLButtonElement).disabled || el.closest("fieldset[disabled]") !== null,
    )
    expect(blocked, `"${String(name)}" #${i} is usable by a read-only user`).toBe(true)
  }
  expect(visible, `no visible "${String(name)}" control was checked`).toBeGreaterThan(0)
}

async function expectHiddenFromReadOnly(
  page: Page,
  writerPage: Page,
  scope: (p: Page) => Locator,
  name: RegExp | string,
): Promise<void> {
  await expect(scope(writerPage).getByRole("button", { name }).first()).toBeVisible({ timeout: 15_000 })
  await expect(scope(page).getByRole("button", { name })).toHaveCount(0)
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
  test.describe.configure({ mode: "serial" })
  test.beforeAll(seedReadOnlyRows)
  test.afterAll(removeReadOnlyRows)

  test("COG data control bar", async ({ page }) => {
    await page.goto("/dashboard/cog-data")
    for (const name of [/clear all/i, /mass upload/i, /match pricing/i, /add entry/i, /^import/i]) {
      await expectNoUsableControl(page, name)
    }
  })

  test("COG pricing list has no delete", async ({ page, browser }) => {
    test.setTimeout(90_000)
    const writer = await browser.newContext({ storageState: "tests/e2e/.auth/facility.json" })
    const writerPage = await writer.newPage()
    for (const p of [page, writerPage]) {
      await p.goto("/dashboard/cog-data")
      await p.getByRole("tab", { name: "Pricing List" }).click()
    }
    await expectHiddenFromReadOnly(page, writerPage, (p) => p.locator("body"), "Delete pricing row")
    await writer.close()
  })

  test("contract Pricing tab upload and category mapping", async ({ page }) => {
    await openFirstFacilityContract(page)
    await page.getByRole("tab", { name: /^pricing/i }).click()
    await expectNoUsableControl(page, /upload pricing file/i)
    await expectNoUsableControl(page, /map categories/i)
  })

  test("renewal alert settings save", async ({ page }) => {
    await page.goto("/dashboard/renewals")
    await page.getByRole("button", { name: /alert settings/i }).click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await expectNoUsableControl(page, /save settings/i)
  })

  test("alerts inbox resolve and dismiss", async ({ page, browser }) => {
    test.setTimeout(90_000)
    const writer = await browser.newContext({ storageState: "tests/e2e/.auth/facility.json" })
    const writerPage = await writer.newPage()
    const row = (p: Page) => p.locator("main")
    for (const p of [page, writerPage]) {
      await p.goto("/dashboard/alerts")
      await expect(p.getByText(RO_FACILITY_ALERT_TITLE).first()).toBeVisible({ timeout: 30_000 })
    }
    await expectHiddenFromReadOnly(page, writerPage, row, /^resolve$/i)
    await expectHiddenFromReadOnly(page, writerPage, row, /^dismiss$/i)
    await writer.close()
  })

  test("pending submission review decisions", async ({ page }) => {
    await page.goto("/dashboard/contracts?tab=pending")
    await page.getByRole("tab", { name: /pending/i }).click()
    const panel = page.getByRole("tabpanel", { name: /pending/i })
    await expect(panel.getByText(RO_PENDING_NAME)).toBeVisible({ timeout: 30_000 })
    await panel.getByRole("button", { name: /^review$/i }).first().click()
    await page.getByRole("tab", { name: /action/i }).click()
    for (const name of [/^approve$/i, /^reject$/i, /request revision/i]) {
      await expectNoUsableControl(page, name)
    }
  })
})

test.describe("read-only vendor user: mutating controls are disabled or absent", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor-user.json" })
  test.describe.configure({ mode: "serial" })
  test.beforeAll(seedReadOnlyRows)
  test.afterAll(removeReadOnlyRows)

  test("deal scorer analyze", async ({ page }) => {
    await page.goto("/vendor/prospective")
    await page.getByRole("tab", { name: /proposals/i }).click()
    await expectNoUsableControl(page, /analyze deal/i)
  })

  test("vendor alerts resolve and dismiss", async ({ page, browser }) => {
    test.setTimeout(90_000)
    const writer = await browser.newContext({ storageState: "tests/e2e/.auth/vendor.json" })
    const writerPage = await writer.newPage()
    const row = (p: Page) => p.locator("main")
    for (const p of [page, writerPage]) {
      await p.goto("/vendor/alerts")
      await expect(p.getByText(RO_VENDOR_ALERT_TITLE).first()).toBeVisible({ timeout: 30_000 })
    }
    await expectHiddenFromReadOnly(page, writerPage, row, /^resolve$/i)
    await expectHiddenFromReadOnly(page, writerPage, row, /^dismiss$/i)
    await writer.close()
  })

  test("contract DCF link", async ({ page }) => {
    await page.goto("/vendor/contracts")
    const link = page
      .locator('tbody a[href^="/vendor/contracts/"]:not([href*="/pending"]):not([href$="/new"])')
      .first()
    await expect(link, "the read-only vendor user should see the vendor's undivisioned contracts").toBeVisible({
      timeout: 30_000,
    })
    await link.click()
    await page.waitForURL(/\/vendor\/contracts\/[^/]+$/, { timeout: 15_000 })
    await page.getByRole("tab", { name: /dcf analysis/i }).click()
    await expectNoUsableControl(page, /link a proposal/i)
  })
})
