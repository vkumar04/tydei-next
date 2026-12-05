import { test, expect } from "../support/test"
import { withDb } from "../support/db"

const CONTRACT_NAME = `e2e Draft Submission ${Date.now()}`

interface StoredDraft {
  id: string
  status: string
  submittedAt: Date
}

async function storedDraft(): Promise<StoredDraft | null> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select id, status, "submittedAt" from pending_contract where "contractName" = $1`,
      [CONTRACT_NAME],
    )
    return (rows[0] as StoredDraft | undefined) ?? null
  })
}

test.describe.serial("vendor saves a submission as a draft", () => {
  let savedAt = 0

  test.afterAll(async () => {
    await withDb(async (c) => {
      const { rows } = await c.query(`select id from pending_contract where "contractName" = $1`, [
        CONTRACT_NAME,
      ])
      for (const row of rows as { id: string }[]) {
        await c.query(`delete from notification where payload->>'pendingId' = $1`, [row.id])
      }
      await c.query(`delete from pending_contract where "contractName" = $1`, [CONTRACT_NAME])
    })
  })

  test.describe("the vendor saves", () => {
    test.use({ storageState: "tests/e2e/.auth/vendor.json" })

    test("saves a draft with only a name and a facility", async ({ page }) => {
      await page.goto("/vendor/contracts/new")
      await page.locator("#contractName").fill(CONTRACT_NAME)
      const facility = page.getByRole("combobox").filter({ hasText: "Select facility" })
      if (await facility.count()) {
        await facility.click()
        await page.getByRole("option", { name: "Lighthouse Surgical Center", exact: true }).click()
      }
      await page.getByRole("button", { name: "Save draft" }).click()
      await expect(page).toHaveURL(/\/vendor\/contracts\/pending$/, { timeout: 20_000 })

      const card = page.locator('[data-slot="card"]', { hasText: CONTRACT_NAME })
      await expect(card.getByText("Draft", { exact: true })).toBeVisible()
      await expect(card.getByRole("link", { name: /Continue editing/ })).toBeVisible()

      const stored = await storedDraft()
      expect(stored?.status).toBe("draft")
      savedAt = new Date(stored!.submittedAt).getTime()
    })
  })

  test.describe("the facility before submit", () => {
    test.use({ storageState: "tests/e2e/.auth/facility.json" })

    test("does not see the draft", async ({ page }) => {
      await page.goto("/dashboard/contracts")
      await page.getByRole("tab", { name: /Pending Approval/ }).click()
      await expect(page.getByText(CONTRACT_NAME)).toHaveCount(0)
      const notified = await withDb(async (c) => {
        const { rows } = await c.query(
          `select count(*)::int as n from notification where payload->>'pendingId' = $1`,
          [(await storedDraft())!.id],
        )
        return (rows[0] as { n: number }).n
      })
      expect(notified).toBe(0)
    })
  })

  test.describe("the vendor submits", () => {
    test.use({ storageState: "tests/e2e/.auth/vendor.json" })

    test("refuses an incomplete draft, then submits it once the dates are set", async ({ page }) => {
      await page.goto("/vendor/contracts/pending")
      const card = page.locator('[data-slot="card"]', { hasText: CONTRACT_NAME })
      await card.getByRole("link", { name: /Continue editing/ }).click()
      await expect(page.getByRole("heading", { name: `Draft: ${CONTRACT_NAME}` })).toBeVisible({
        timeout: 20_000,
      })

      await page.getByRole("button", { name: "Submit for review" }).click()
      await expect(page.getByText(/Draft saved, but not submitted\..*effective and expiration dates/)).toBeVisible({
        timeout: 20_000,
      })
      expect((await storedDraft())?.status).toBe("draft")

      const dates = page.locator('input[type="date"]')
      await dates.nth(0).fill("2027-01-01")
      await dates.nth(1).fill("2029-12-31")
      await page.getByRole("button", { name: "Submit for review" }).click()
      await expect(page).toHaveURL(/\/vendor\/contracts$/, { timeout: 20_000 })

      const stored = await storedDraft()
      expect(stored?.status).toBe("submitted")
      expect(new Date(stored!.submittedAt).getTime()).toBeGreaterThan(savedAt)
    })
  })

  test.describe("the facility after submit", () => {
    test.use({ storageState: "tests/e2e/.auth/facility.json" })

    test("sees the submission for review", async ({ page }) => {
      await page.goto("/dashboard/contracts")
      await page.getByRole("tab", { name: /Pending Approval/ }).click()
      await expect(page.locator('[data-slot="card"]', { hasText: CONTRACT_NAME })).toBeVisible({
        timeout: 20_000,
      })
    })
  })
})
