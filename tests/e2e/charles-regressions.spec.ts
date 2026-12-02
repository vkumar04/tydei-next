import { test, expect } from "../support/test"

test.describe("facility Current State Analysis reports live data", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("models from live spend and never substitutes the demo constants", async ({
    page,
  }) => {
    await page.goto("/dashboard/analysis/prospective")

    await expect(
      page.getByRole("heading", { name: /current state analysis/i }),
    ).toBeVisible({ timeout: 20_000 })

    await expect(page.getByText(/representative model/i)).toHaveCount(0)
    const spendCard = page
      .locator("[data-slot=card]")
      .filter({ hasText: "Current Vendor Spend" })
    await expect(spendCard.getByText("$12.5M")).toHaveCount(0)
    await expect(page.getByText(/vendor spend \$12\.5M/i)).toHaveCount(0)

    const emptyState = page.getByText(/no cog spend data yet/i)
    test.skip(
      (await emptyState.count()) > 0,
      "seed has no COG spend for this facility — the empty state is correct",
    )

    await expect(
      page.getByText(/modeled from your facility.s live spend/i),
    ).toBeVisible({ timeout: 10_000 })

    await expect(
      page.getByText(/sample model .* not this facility/i),
    ).toHaveCount(0)
  })
})

test.describe("vendor prospective workspace", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  test("tab strip is exactly Opportunities / Proposals / Benchmarks / Dividend", async ({
    page,
  }) => {
    await page.goto("/vendor/prospective")

    const tabs = page.getByRole("tab")
    await expect(tabs).toHaveCount(4, { timeout: 20_000 })
    await expect(tabs.nth(0)).toHaveText(/opportunities/i)
    await expect(tabs.nth(1)).toHaveText(/proposals/i)
    await expect(tabs.nth(2)).toHaveText(/benchmarks/i)
    await expect(tabs.nth(3)).toHaveText(/dividend \/ dcf/i)

    await expect(page.getByRole("tab", { name: /analytics/i })).toHaveCount(0)
  })

  test("Deal Scorer exposes the 'Working on proposal' picker in the embedded flow", async ({
    page,
  }) => {
    await page.goto("/vendor/prospective")
    await expect(page.getByRole("tab")).toHaveCount(4, { timeout: 20_000 })
    await page.getByRole("tab", { name: /proposals/i }).click()

    await expect(page.getByText("Deal Scorer").first()).toBeVisible({
      timeout: 20_000,
    })

    await expect(page.getByText("Working on proposal")).toBeVisible({
      timeout: 10_000,
    })

    const picker = page.locator("#attach-proposal")
    await expect(picker).toBeVisible()
    await expect(picker).toHaveRole("combobox")

    await picker.click()
    await expect(
      page.getByRole("option", { name: /don.t attach/i }),
    ).toBeVisible({ timeout: 10_000 })
    await page.keyboard.press("Escape")
  })

  test("Benchmarks tab offers Download template beside the import controls", async ({
    page,
  }) => {
    await page.goto("/vendor/prospective")
    await expect(page.getByRole("tab")).toHaveCount(4, { timeout: 20_000 })
    await page.getByRole("tab", { name: /benchmarks/i }).click()

    await expect(
      page.getByText(/product pricing benchmarks/i).first(),
    ).toBeVisible({ timeout: 20_000 })

    await expect(
      page.getByRole("button", { name: /download template/i }),
    ).toBeVisible({ timeout: 10_000 })
    await expect(
      page.getByRole("button", { name: /import benchmarks/i }).first(),
    ).toBeVisible()
  })
})

test.describe("vendor settings Identity tab", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  test("renders the 'Also known as' alias card", async ({ page }) => {
    await page.goto("/vendor/settings")

    await expect(page).toHaveURL(/\/vendor\/settings/, { timeout: 20_000 })

    const identityTab = page.getByRole("tab", { name: /identity/i })
    await expect(identityTab).toBeVisible({ timeout: 20_000 })
    await identityTab.click()

    const panel = page.getByRole("tabpanel")
    await expect(panel.getByText(/also known as/i)).toBeVisible({
      timeout: 10_000,
    })
    await expect(panel.getByLabel(/new alias/i)).toBeVisible()
    await expect(
      panel.getByRole("button", { name: /add alias/i }),
    ).toBeVisible()
  })
})

test.describe("facility new-contract Upload PDF tab", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("renders the AI-extraction drop zone", async ({ page }) => {
    await page.goto("/dashboard/contracts/new")

    const pdfTab = page.getByRole("tab", { name: /upload pdf/i })
    await expect(pdfTab).toBeVisible({ timeout: 20_000 })
    await pdfTab.click()

    await expect(
      page.getByText(/drop your contract pdf here/i),
    ).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText(/select pdf/i).first()).toBeVisible()
  })
})
