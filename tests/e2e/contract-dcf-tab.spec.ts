import { test, expect } from "../support/test"
import { type Page } from "@playwright/test"

test.use({ storageState: "tests/e2e/.auth/vendor.json" })

async function openFirstContractDcfTab(page: Page) {
  await page.goto("/vendor/contracts")
  const rows = page.locator("tbody tr")
  await expect(rows.first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('tbody [data-slot="skeleton"]')).toHaveCount(0, {
    timeout: 30_000,
  })

  const firstContract = page.getByRole("link", { name: /view|detail/i }).first()
  if ((await rows.count()) === 0) test.skip(true, "no contracts seeded")

  if (await firstContract.isVisible().catch(() => false)) {
    await firstContract.click()
  } else {
    await rows.first().click()
  }
  await page.waitForURL(/\/vendor\/contracts\/[^/]+$/, { timeout: 15_000 })

  const dcfTab = page.getByRole("tab", { name: /dcf analysis/i })
  await expect(dcfTab).toBeVisible({ timeout: 15_000 })
  await dcfTab.click()
}

test("contract detail exposes a DCF Analysis tab", async ({ page }) => {
  await openFirstContractDcfTab(page)

  await expect(
    page.getByText(/DCF proposals linked to this contract/i),
  ).toBeVisible()
  await expect(
    page.getByText(/No DCF proposals linked yet|Growth assumption/),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: /link a proposal/i })).toBeVisible()
})

test("an untouched growth slider makes the contract tab agree with the proposal", async ({
  page,
}) => {
  const name = `E2E DCF identity ${Date.now()}`

  await page.goto("/vendor/prospective")
  await page.getByRole("tab", { name: /dividend \/ dcf/i }).click()
  await page.getByRole("button", { name: /save proposal/i }).click()
  await page.getByLabel("Proposal name", { exact: true }).fill(name)
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText(`Saved “${name}”`)).toBeVisible({ timeout: 15_000 })

  await openFirstContractDcfTab(page)

  await page.getByRole("button", { name: /link a proposal/i }).click()
  await page.getByRole("button", { name: new RegExp(name, "i") }).first().click()

  await expect(page.getByText(/this proposal's own rate/i)).toBeVisible({
    timeout: 15_000,
  })

  const statCard = (label: string) =>
    page.getByText(label, { exact: true }).locator("..")

  const npvCard = statCard("NPV (net of capital)")
  const headline = (await npvCard.locator("> div").nth(1).textContent())?.trim()
  const sub = (await npvCard.locator("> div").nth(2).textContent())?.trim()

  const proposalAlone = sub?.match(/proposal alone (\S+)/)?.[1]
  expect(headline, "NPV headline should render").toBeTruthy()
  expect(proposalAlone, "sub-line should name the proposal's own NPV").toBeTruthy()

  const tierSub = (await statCard("Rebate tier")
    .locator("> div")
    .nth(2)
    .textContent())?.trim()

  if (tierSub === "no spend-dollar ladder") {
    expect(headline).toBe(proposalAlone)
  } else {
    const num = (s: string) => Number(s.replace(/[^0-9.-]/g, "")) * (s.includes("M") ? 1_000_000 : s.includes("k") ? 1_000 : 1)
    expect(num(headline!)).toBeGreaterThanOrEqual(num(proposalAlone!) - 0.01)
  }

  await page.goto("/vendor/prospective")
  await page.getByRole("tab", { name: /dividend \/ dcf/i }).click()
  await page.getByRole("button", { name: /^saved/i }).click()
  await page.getByRole("button", { name: `Delete ${name}` }).click()
  await expect(page.getByText("Proposal deleted")).toBeVisible()
})
