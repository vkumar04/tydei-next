import { test, expect } from "../support/test"
import { type Page } from "@playwright/test"

test.use({ storageState: "tests/e2e/.auth/vendor.json" })

async function openDividendTab(page: Page) {
  await page.goto("/vendor/prospective")
  await page.getByRole("tab", { name: /dividend \/ dcf/i }).click()
  await expect(
    page.getByRole("heading", { name: /dividend & dcf impact report/i }),
  ).toBeVisible()
}

test("dividend tab renders the default accretive scenario", async ({ page }) => {
  await openDividendTab(page)

  await expect(
    page.getByText("This purchase increases the dividend"),
  ).toBeVisible()
  await expect(page.getByText("Steady-State P&L — Before vs. After")).toBeVisible()
  await expect(page.getByText("Enterprise Value Impact")).toBeVisible()
})

test("scenario edits flip the verdict live", async ({ page }) => {
  await openDividendTab(page)

  await page.getByLabel("Incremental cases / year").fill("0")
  await page.getByLabel("Supply cost change per case").fill("500")
  await expect(
    page.getByText("This purchase reduces the dividend"),
  ).toBeVisible()

  await page.getByLabel("Supply cost change per case").fill("-100")
  await expect(
    page.getByText("This purchase increases the dividend"),
  ).toBeVisible()
})

test("empty state prompts an upload when the vendor has no payor data", async ({
  page,
}) => {
  await openDividendTab(page)

  const emptyPrompt = page.getByText(/upload payor volume data to select/i)
  const picker = page.getByText(/no payor data yet/i)
  if (await picker.isVisible().catch(() => false)) {
    await expect(emptyPrompt).toBeVisible()
    await expect(page.getByText("Payor-Reported Volume")).toHaveCount(0)
  }
  await expect(
    page.getByText(/this purchase (increases|reduces) the dividend/i),
  ).toBeVisible()
})

test("uploaded payor data drives the volume, Medicare rate, and the model", async ({
  page,
}) => {
  await openDividendTab(page)

  await page.getByRole("button", { name: /upload payor data/i }).click()
  await page.getByRole("button", { name: /unconnected facility/i }).click()
  const facilityName = `E2E Payor Facility ${Date.now()}`
  await page
    .getByPlaceholder("e.g. Coastal Surgery Center")
    .fill(facilityName)
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/fixtures/payor-volume.csv")
  await page.getByRole("button", { name: /save payor data/i }).click()

  await expect(
    page.getByText(
      /3 groups · 880 cases\/yr · 2025-Q2, 2025-Q3, 2025-Q4, 2026-Q1 · payor-volume\.csv/,
    ),
  ).toBeVisible({ timeout: 15_000 })

  await page.getByRole("button", { name: "Total Knee Replacement", exact: true }).click()
  await page.getByRole("button", { name: "Total Hip Replacement", exact: true }).click()

  await expect(page.getByText("2 selected · 770 cases/yr")).toBeVisible()
  await expect(
    page.getByText("Derived from the selected payor groups"),
  ).toBeVisible()

  await expect(page.getByText("Payor-Reported Volume")).toBeVisible()
  await expect(
    page.getByLabel("Total Knee Replacement 2026 Q1 case volume"),
  ).toHaveValue("140")

  await expect(page.getByText("(volume-weighted blend)")).toBeVisible()
  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("9471")
  await expect(page.getByText("$11,365")).toBeVisible()

  await page
    .getByLabel("Total Knee Replacement 2026 Q1 case volume")
    .fill("240")
  await expect(page.getByText("2 selected · 870 cases/yr")).toBeVisible()
  await expect(page.getByText(/\+100 cases\/yr vs\. the payor baseline/)).toBeVisible()
})

test("save, reopen, and delete a dividend proposal", async ({ page }) => {
  const proposalName = `E2E dividend proposal ${Date.now()}`
  await openDividendTab(page)

  await page.getByRole("button", { name: /save proposal/i }).click()
  await page.getByLabel("Proposal name", { exact: true }).fill(proposalName)
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText(`Saved “${proposalName}”`)).toBeVisible()

  await expect(page.getByText(proposalName).first()).toBeVisible()

  await page.reload()
  await page.getByRole("tab", { name: /dividend \/ dcf/i }).click()
  await page.getByRole("button", { name: /^saved/i }).click()
  const savedDialog = page.getByRole("dialog")
  await expect(savedDialog.getByText(proposalName)).toBeVisible()
  await savedDialog
    .locator("div")
    .filter({ hasText: proposalName })
    .getByRole("button", { name: "Open" })
    .first()
    .click()
  await expect(page.getByText(`Loaded “${proposalName}”`)).toBeVisible()

  await page.getByRole("button", { name: /^saved/i }).click()
  await page
    .getByRole("button", { name: `Delete ${proposalName}` })
    .click()
  await expect(page.getByText("Proposal deleted")).toBeVisible()
})

test("uploaded P&L replaces the example proforma and drives the model", async ({
  page,
}) => {
  await openDividendTab(page)

  await expect(page.getByText(/Using the 1.2× Medicare example/)).toBeVisible()
  await expect(page.getByText("$12,465,463").first()).toBeVisible()

  await page.getByRole("button", { name: /upload p&l/i }).click()
  await page.getByRole("button", { name: /unconnected facility/i }).click()
  const facilityName = `E2E P&L Facility ${Date.now()}`
  await page.getByPlaceholder("e.g. Coastal Surgery Center").fill(facilityName)
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/fixtures/proforma.csv")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  await expect(
    page.getByText(new RegExp(`Loaded from the uploaded statement for ${facilityName}`)),
  ).toBeVisible({ timeout: 15_000 })

  await expect(page.getByText("$40,000,000").first()).toBeVisible()
  await expect(page.getByText("$17,895,000").first()).toBeVisible()

  await page.getByRole("button", { name: /reset to example/i }).click()
  await expect(page.getByText(/Using the 1.2× Medicare example/)).toBeVisible()
  await expect(page.getByText("$12,465,463").first()).toBeVisible()
})

test("uploaded Medicare rates shadow the built-in table", async ({ page }) => {
  await openDividendTab(page)

  await page.getByRole("button", { name: /upload payor data/i }).click()
  await page.getByRole("button", { name: /unconnected facility/i }).click()
  await page
    .getByPlaceholder("e.g. Coastal Surgery Center")
    .fill(`E2E Rates Facility ${Date.now()}`)
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/fixtures/payor-volume.csv")
  await page.getByRole("button", { name: /save payor data/i }).click()
  await expect(page.getByText(/3 groups · 880 cases\/yr/)).toBeVisible({
    timeout: 15_000,
  })
  await page
    .getByRole("button", { name: "Total Knee Replacement", exact: true })
    .click()

  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("9393")

  const setName = `E2E CY2026 ${Date.now()}`
  await page.getByRole("button", { name: /upload rates/i }).click()
  await page.getByLabel("Rate set name").fill(setName)
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/fixtures/medicare-rates.csv")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("9750", {
    timeout: 15_000,
  })
  await expect(page.getByText("$11,700")).toBeVisible()

  await page.getByRole("combobox").filter({ hasText: setName }).click()
  await page.getByRole("option", { name: /built-in/i }).click()
  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("9393")
})

test("an Excel-exported P&L with a title row imports the ANNUAL column", async ({
  page,
}) => {
  await openDividendTab(page)

  await page.getByRole("button", { name: /upload p&l/i }).click()
  await page.getByRole("button", { name: /unconnected facility/i }).click()
  await page
    .getByPlaceholder("e.g. Coastal Surgery Center")
    .fill(`E2E Excel Export ${Date.now()}`)
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/fixtures/proforma-excel-export.csv")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  await expect(page.getByText("$40,000,000").first()).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.getByText("$17,895,000").first()).toBeVisible()
  await expect(page.getByText("$583").first()).toHaveCount(0)
})

test("editing an authoritative Medicare rate overrides the built-in estimate", async ({
  page,
}) => {
  await openDividendTab(page)

  await page.getByRole("button", { name: /upload payor data/i }).click()
  await page.getByRole("button", { name: /unconnected facility/i }).click()
  await page
    .getByPlaceholder("e.g. Coastal Surgery Center")
    .fill(`E2E Rate Editor ${Date.now()}`)
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/e2e/fixtures/payor-volume.csv")
  await page.getByRole("button", { name: /save payor data/i }).click()
  await expect(page.getByText(/3 groups · 880 cases\/yr/)).toBeVisible({
    timeout: 15_000,
  })
  await page
    .getByRole("button", { name: "Total Knee Replacement", exact: true })
    .click()

  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("9393")

  await page.getByRole("button", { name: /^medicare rates/i }).click()
  await expect(
    page.getByRole("heading", { name: /authoritative medicare rates/i }),
  ).toBeVisible()
  const kneeRate = page.getByLabel("Rate per case for Total Knee Replacement")
  await expect(kneeRate).toHaveValue("9393.16")
  await kneeRate.fill("10200")
  await expect(page.getByText("1 unsaved")).toBeVisible()
  await page.getByRole("button", { name: /save changes/i }).click()
  await expect(page.getByText(/Saved 1 authoritative rate/)).toBeVisible({
    timeout: 15_000,
  })

  await expect(page.getByText("Authoritative").first()).toBeVisible()
  await page.keyboard.press("Escape")

  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("10200")
  await expect(page.getByText("$12,240")).toBeVisible()

  await page.getByRole("button", { name: /^medicare rates/i }).click()
  await page.getByRole("button", { name: /revert/i }).first().click()
  await expect(page.getByText(/Reverted to the underlying rate/)).toBeVisible({
    timeout: 15_000,
  })
  await page.keyboard.press("Escape")
  await expect(page.getByLabel("Medicare rate ($/case)")).toHaveValue("9393")
})

test("the rate editor filters, and filtering preserves unsaved edits", async ({
  page,
}) => {
  await openDividendTab(page)
  await page.getByRole("button", { name: /^medicare rates/i }).click()
  await expect(
    page.getByRole("heading", { name: /authoritative medicare rates/i }),
  ).toBeVisible()

  await expect(page.getByText(/^23 rows$/)).toBeVisible()

  const knee = page.getByLabel("Rate per case for Total Knee Replacement")
  await knee.fill("10200")
  await expect(page.getByText(/23 rows · 1 edited/)).toBeVisible()

  await page.getByLabel("Filter Medicare rates").fill("hip")
  await expect(page.getByText(/of 23 rows/)).toBeVisible()
  await expect(knee).toHaveCount(0)
  await expect(page.getByText(/· 1 edited/)).toBeVisible()

  await page.getByLabel("Filter Medicare rates").fill("")
  await expect(
    page.getByLabel("Rate per case for Total Knee Replacement"),
  ).toHaveValue("10200")

  await page.getByLabel("Filter Medicare rates").fill("zzzznope")
  await expect(page.getByText(/No rate matches/)).toBeVisible()
})

test("rate editor rows lay out in columns — inputs stack, nothing overflows", async ({
  page,
}) => {
  await openDividendTab(page)
  await page.getByRole("button", { name: /^medicare rates/i }).click()
  await expect(
    page.getByRole("heading", { name: /authoritative medicare rates/i }),
  ).toBeVisible()

  const geom = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const row = dialog?.querySelector('[data-slot="table"] tbody tr')
    if (!row) return null
    const cells = [...row.querySelectorAll("td")]
    const inputs = [...cells[0].querySelectorAll("input")]
    const r = (el: Element) => el.getBoundingClientRect()
    return {
      nameCell: { x: r(cells[0]).x, right: r(cells[0]).right },
      cptCell: { x: r(cells[1]).x },
      nameInput: { y: r(inputs[0]).y, right: r(inputs[0]).right },
      noteInput: { y: r(inputs[1]).y, right: r(inputs[1]).right },
    }
  })
  expect(geom).not.toBeNull()
  const g = geom!

  expect(g.noteInput.y).toBeGreaterThan(g.nameInput.y)
  expect(g.nameInput.right).toBeLessThanOrEqual(g.nameCell.right + 1)
  expect(g.noteInput.right).toBeLessThanOrEqual(g.nameCell.right + 1)
  expect(g.noteInput.right).toBeLessThanOrEqual(g.cptCell.x + 1)
})

test("a saved DCF proposal is listed on Opportunities and opens in the DCF tab", async ({
  page,
}) => {
  const name = `E2E Opportunity DCF ${Date.now()}`
  await openDividendTab(page)
  await page.getByRole("button", { name: /save proposal/i }).click()
  await page.getByLabel("Proposal name", { exact: true }).fill(name)
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText(`Saved “${name}”`)).toBeVisible({ timeout: 15_000 })

  await page.getByRole("tab", { name: /opportunities/i }).click()
  await expect(page.getByText("Dividend / DCF proposals")).toBeVisible()
  const card = page.getByRole("button", {
    name: `Open ${name} in the Dividend / DCF tab`,
  })
  await expect(card).toBeVisible()

  await card.click()
  await expect(
    page.getByRole("heading", { name: /dividend & dcf impact report/i }),
  ).toBeVisible()
  await expect(page.getByText(`Loaded “${name}”`)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(name).first()).toBeVisible()
  await expect(page.getByRole("heading", { name: /proposal details/i })).toHaveCount(0)

  await page.getByRole("button", { name: /^saved/i }).click()
  await page.getByRole("button", { name: `Delete ${name}` }).click()
  await expect(page.getByText("Proposal deleted")).toBeVisible()
})
