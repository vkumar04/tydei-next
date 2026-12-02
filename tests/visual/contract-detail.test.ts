import { test, expect, type Page } from "@playwright/test"

test.use({ storageState: "tests/visual/.auth/state.json" })

const CONTRACT_TABS = [
  "Overview",
  "Transactions",
  "Performance",
  "Rebates & Tiers",
  "Pricing",
  "Documents",
] as const

const CONTRACT_ACTIONS = [
  "Edit Contract",
  "Add Amendment",
  "Export",
  "Delete contract",
] as const

async function expectText(page: Page, texts: string[]): Promise<void> {
  for (const t of texts) {
    await expect(page.getByText(t, { exact: false }).first()).toBeVisible({
      timeout: 10_000,
    })
  }
}

async function openFirstContract(page: Page): Promise<void> {
  await page.goto("/dashboard/contracts")
  const firstContractLink = page
    .locator("table tbody tr")
    .first()
    .getByRole("link")
    .first()
  await expect(firstContractLink).toBeVisible({ timeout: 20_000 })
  await firstContractLink.click()
  await page.waitForURL(/\/dashboard\/contracts\/[^/]+$/, { timeout: 20_000 })
}

test("contract detail has stat cards + the full tab strip", async ({ page }) => {
  await openFirstContract(page)

  await expectText(page, [
    "Contract Value",
    "Current Spend",
    "Rebates Earned",
    "Days Until Expiration",
  ])

  const tabStrip = page.getByRole("tablist").first()
  await expect(tabStrip.getByRole("tab")).toHaveCount(CONTRACT_TABS.length)
  for (const name of CONTRACT_TABS) {
    await expect(tabStrip.getByRole("tab", { name, exact: true })).toBeVisible()
  }

  await expect(
    page.getByRole("tab", { name: "Overview", exact: true }),
  ).toHaveAttribute("data-state", "active")
  await expectText(page, ["Contract Details", "Contract Type"])

  for (const name of CONTRACT_ACTIONS) {
    await expect(
      page.getByRole("button", { name, exact: true }),
    ).toBeVisible()
  }

  await page.getByRole("tab", { name: "Transactions", exact: true }).click()
  const emptyLedger = page.getByText("Transaction Ledger")
  const populatedLedger = page.getByText("Contract Transactions")
  await expect(emptyLedger.or(populatedLedger).first()).toBeVisible({
    timeout: 20_000,
  })

  await page.getByRole("tab", { name: "Rebates & Tiers", exact: true }).click()
  await expect(page.getByText("Terms & Tiers").first()).toBeVisible({
    timeout: 15_000,
  })

  await page.getByRole("tab", { name: "Documents", exact: true }).click()
  await expect(
    page.getByRole("tabpanel").getByText("Documents").first(),
  ).toBeVisible({ timeout: 15_000 })
})

test("new contract — Upload PDF is the default entry mode", async ({ page }) => {
  await page.goto("/dashboard/contracts/new")

  await expect(page.getByRole("tab", { name: /Upload PDF/i })).toHaveAttribute(
    "data-state",
    "active",
  )
  await expect(
    page.getByRole("tab", { name: /AI Assistant/i }),
  ).toHaveAttribute("data-state", "inactive")

  await page.getByRole("tab", { name: /AI Assistant/i }).click()
  await expect(
    page.getByRole("button", { name: /Start AI Extraction/i }),
  ).toBeVisible({ timeout: 10_000 })
})

test("new contract — Upload PDF tab has pricing + document sections", async ({
  page,
}) => {
  await page.goto("/dashboard/contracts/new")
  await page.getByRole("tab", { name: /Upload PDF/i }).click()

  await expectText(page, [
    "Upload Contract PDF",
    "Upload Pricing File",
    "Additional Documents",
  ])
})

test("new contract — Manual Entry has all form sections", async ({ page }) => {
  await page.goto("/dashboard/contracts/new")
  await page.getByRole("tab", { name: /Manual Entry/i }).click()

  await expectText(page, [
    "Basic Information",
    "Contract Dates",
    "Financial Details",
    "Contract Terms",
  ])

  for (const name of ["Create Contract", "Save as Draft"]) {
    await expect(
      page.getByRole("button", { name, exact: true }).first(),
    ).toBeVisible({ timeout: 10_000 })
  }
  await expect(
    page.getByRole("link", { name: "Cancel", exact: true }).first(),
  ).toBeVisible({ timeout: 10_000 })
  await expectText(page, ["Pricing File"])
})
