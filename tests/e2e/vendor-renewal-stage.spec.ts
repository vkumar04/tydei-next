import type { Page } from "@playwright/test"
import { test, expect } from "../support/test"
import { vendorIdForUser, withDb } from "../support/db"

type StageLabel = "Upcoming" | "In Progress" | "Healthy"

interface Candidate {
  id: string
  name: string
  automatic: StageLabel
}

async function renewalCandidate(vendorId: string): Promise<Candidate> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select id, name, ("expirationDate"::date - current_date) as days from contract
        where "vendorId" = $1 and "vendorDivisionId" is null
          and status in ('active', 'expiring')
          and "expirationDate" > now() and "expirationDate" <= now() + interval '360 days'
        order by "expirationDate", id limit 1`,
      [vendorId],
    )
    const row = rows[0] as { id: string; name: string; days: number } | undefined
    if (!row) throw new Error("no renewal-window contract for the demo vendor — is the database seeded?")
    const automatic: StageLabel = row.days <= 90 ? "In Progress" : row.days <= 180 ? "Upcoming" : "Healthy"
    return { id: row.id, name: row.name, automatic }
  })
}

async function clearOverride(contractId: string) {
  await withDb((c) =>
    c.query(`delete from vendor_renewal_stage_override where "contractId" = $1`, [contractId]),
  )
}

async function tabCount(page: Page, label: StageLabel): Promise<number> {
  const text = await page.getByRole("tab", { name: new RegExp(`^${label} \\(`) }).innerText()
  const match = /\((\d+)\)/.exec(text)
  if (!match) throw new Error(`no count on the ${label} tab: ${text}`)
  return Number(match[1])
}

test.use({ storageState: "tests/e2e/.auth/vendor.json" })

test.describe.serial("vendor moves a contract between renewal stages", () => {
  let candidate: Candidate

  test.beforeAll(async () => {
    candidate = await renewalCandidate(await vendorIdForUser())
    await clearOverride(candidate.id)
  })

  test.afterAll(async () => {
    if (candidate) await clearOverride(candidate.id)
  })

  test("a read-only vendor user sees no move control", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.auth/vendor-user.json" })
    const page = await context.newPage()
    await page.goto("/vendor/renewals")
    await page.getByRole("tab", { name: new RegExp(`^${candidate.automatic} \\(`) }).click()
    await expect(page.getByRole("cell", { name: candidate.name }).first()).toBeVisible()
    await expect(
      page.getByRole("button", { name: `Move ${candidate.name} to another renewal stage` }),
    ).toHaveCount(0)
    await context.close()
  })

  test("moves the contract, updates the tab counts, and resets", async ({ page }) => {
    const target: StageLabel = candidate.automatic === "In Progress" ? "Upcoming" : "In Progress"
    await page.goto("/vendor/renewals")
    await page.getByRole("tab", { name: new RegExp(`^${candidate.automatic} \\(`) }).click()
    const fromBefore = await tabCount(page, candidate.automatic)
    const toBefore = await tabCount(page, target)

    await page.getByRole("button", { name: `Move ${candidate.name} to another renewal stage` }).click()
    await page.getByRole("menuitem", { name: target }).click()
    await expect(page.getByText(`Moved to ${target}`)).toBeVisible()

    await expect.poll(() => tabCount(page, target)).toBe(toBefore + 1)
    expect(await tabCount(page, candidate.automatic)).toBe(fromBefore - 1)

    await page.getByRole("tab", { name: new RegExp(`^${target} \\(`) }).click()
    await expect(
      page.getByText(`Set manually · Automatic: ${candidate.automatic}`).first(),
    ).toBeVisible()

    await page.getByRole("button", { name: `Move ${candidate.name} to another renewal stage` }).click()
    await page.getByRole("menuitem", { name: "Reset to automatic" }).click()
    await expect(page.getByText("Stage reset to automatic")).toBeVisible()
    await expect.poll(() => tabCount(page, target)).toBe(toBefore)
    expect(await tabCount(page, candidate.automatic)).toBe(fromBefore)
  })
})
