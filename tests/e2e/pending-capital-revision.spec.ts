import { test, expect } from "../support/test"
import { facilityIdByName, vendorIdForUser, withDb } from "../support/db"

const PENDING_ID = `e2e-pending-capital-${Date.now()}`
const CONTRACT_NAME = `e2e Capital Revision ${Date.now()}`

interface StoredCapital {
  status: string
  capitalCost: string | null
  interestRate: string | null
  termMonths: number | null
  capitalLineItems: { contractTotal: number; interestRate: number; termMonths: number }[]
}

async function storedCapital(): Promise<StoredCapital> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select status, "capitalCost", "interestRate", "termMonths", "capitalLineItems"
         from pending_contract where id = $1`,
      [PENDING_ID],
    )
    return rows[0] as StoredCapital
  })
}

test.describe.serial("pending capital revision", () => {
  test.beforeAll(async () => {
    const vendorId = await vendorIdForUser()
    const facilityId = await facilityIdByName()
    await withDb((c) =>
      c.query(
        `insert into pending_contract
           (id, "vendorId", "vendorName", "facilityId", "facilityName", "contractName", "contractType",
            status, "capitalCost", "interestRate", "termMonths", "downPayment", "paymentCadence",
            "amortizationShape", "capitalLineItems", "reviewNotes")
         select $1, v.id, v.name, f.id, f.name, $4, 'capital', 'revision_requested',
                900000, 0.09, 12, 0, 'annual', 'symmetrical', $5::jsonb, 'Please confirm the rate'
           from vendor v, facility f where v.id = $2 and f.id = $3`,
        [
          PENDING_ID,
          vendorId,
          facilityId,
          CONTRACT_NAME,
          JSON.stringify([
            {
              description: "e2e Robot",
              contractTotal: 500000,
              initialSales: 50000,
              interestRate: 0,
              termMonths: 60,
              paymentType: "fixed",
              paymentCadence: "monthly",
            },
          ]),
        ],
      ),
    )
  })

  test.afterAll(async () => {
    await withDb(async (c) => {
      await c.query(`delete from notification where payload->>'pendingId' = $1`, [PENDING_ID])
      await c.query(`delete from pending_contract where id = $1`, [PENDING_ID])
    })
  })

  test.describe("the vendor", () => {
    test.use({ storageState: "tests/e2e/.auth/vendor.json" })

    test("edits the stored capital item and resubmits", async ({ page }) => {
      await page.goto(`/vendor/contracts/pending/${PENDING_ID}/edit`)
      await expect(page.getByLabel("Capital Cost ($)")).toHaveValue("500000")
      await expect(page.getByLabel("Interest Rate (%)")).toHaveValue("0")
      await expect(page.getByLabel("Term (months)")).toHaveValue("60")
      await expect(page.getByLabel("Down Payment ($)")).toHaveValue("50000")

      await page.getByLabel("Interest Rate (%)").fill("5")
      await page.getByRole("button", { name: "Save & Resubmit" }).click()
      await expect(page).toHaveURL(/\/vendor\/contracts$/, { timeout: 20_000 })

      const stored = await storedCapital()
      expect(stored.status).toBe("submitted")
      expect(stored.capitalLineItems).toHaveLength(1)
      expect(stored.capitalLineItems[0]).toMatchObject({
        contractTotal: 500000,
        interestRate: 0.05,
        termMonths: 60,
      })
      expect(Number(stored.capitalCost)).toBe(500000)
      expect(Number(stored.interestRate)).toBe(0.05)
      expect(stored.termMonths).toBe(60)
    })
  })

  test.describe("the facility", () => {
    test.use({ storageState: "tests/e2e/.auth/facility.json" })

    test("reviews the values approval will use", async ({ page }) => {
      await page.goto("/dashboard/contracts")
      await page.getByRole("tab", { name: /Pending Approval/ }).click()
      const card = page.locator('[data-slot="card"]', { hasText: CONTRACT_NAME })
      await card.getByRole("button", { name: "Review" }).click()
      const details = page.getByTestId("pending-capital-details")
      await expect(details).toBeVisible()
      await expect(details).toContainText("Capital cost$500,000")
      await expect(details).toContainText("Interest rate5.00%")
      await expect(details).toContainText("Term60 months")
      await expect(details).toContainText("Down payment$50,000")
      await expect(details).not.toContainText("9.00%")
    })

    test("cannot decide on a version that changed after the dialog opened", async ({ page }) => {
      await page.goto("/dashboard/contracts")
      await page.getByRole("tab", { name: /Pending Approval/ }).click()
      const card = page.locator('[data-slot="card"]', { hasText: CONTRACT_NAME })
      await card.getByRole("button", { name: "Review" }).click()
      await expect(page.getByTestId("pending-capital-details")).toBeVisible()

      await withDb((c) =>
        c.query(
          `update pending_contract set "submittedAt" = "submittedAt" + interval '1 minute' where id = $1`,
          [PENDING_ID],
        ),
      )

      await page.getByRole("tab", { name: "Action" }).click()
      await page.getByPlaceholder(/Review notes/).fill("e2e stale decision")
      await page.getByRole("button", { name: "Request Revision" }).click()
      await expect(
        page.getByText("This submission changed since you opened it. Reload to review the latest version."),
      ).toBeVisible()
      expect((await storedCapital()).status).toBe("submitted")
    })
  })
})
