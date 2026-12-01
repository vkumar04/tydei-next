import { test, expect } from "@playwright/test"
import { withDb } from "../support/db"

const CONTRACT_NAME = "Stryker Mako Service Plan"

let contractId = ""

test.describe.serial("vendor division isolation", () => {
  test.beforeAll(async () => {
    await withDb(async (c) => {
      const { rows } = await c.query<{ contractId: string; divisionId: string }>(
        `SELECT ct.id AS "contractId", d.id AS "divisionId"
           FROM contract ct
           JOIN vendor v ON v.id = ct."vendorId"
           JOIN vendor_division d ON d."vendorId" = v.id AND d.code = 'INST'
          WHERE ct.name = $1
          LIMIT 1`,
        [CONTRACT_NAME],
      )
      if (!rows[0]) throw new Error(`seed is missing ${CONTRACT_NAME} or the Stryker INST division`)
      contractId = rows[0].contractId
      await c.query(`UPDATE contract SET "vendorDivisionId" = $1 WHERE id = $2`, [
        rows[0].divisionId,
        contractId,
      ])
    })
  })

  test.afterAll(async () => {
    if (!contractId) return
    await withDb((c) =>
      c.query(`UPDATE contract SET "vendorDivisionId" = NULL WHERE id = $1`, [contractId]),
    )
  })

  test.describe("a vendor user outside the contract's division", () => {
    test.use({ storageState: "tests/e2e/.auth/vendor-user.json" })

    test("does not see the division's contract in the list", async ({ page }) => {
      await page.goto("/vendor/contracts")
      await expect(page.getByText("Stryker Joint Replacement Agreement").first()).toBeVisible()
      await expect(page.getByText(CONTRACT_NAME)).toHaveCount(0)
    })

    test("gets a 404 for the division's contract detail", async ({ page }) => {
      await page.goto(`/vendor/contracts/${contractId}`)
      await expect(page.getByRole("heading", { name: "404" })).toBeVisible()
      await expect(page.getByText(CONTRACT_NAME)).toHaveCount(0)
    })
  })

  test.describe("the vendor super user", () => {
    test.use({ storageState: "tests/e2e/.auth/vendor.json" })

    test("still sees the contract and can manage its division", async ({ page }) => {
      await page.goto("/vendor/contracts")
      await expect(page.getByText(CONTRACT_NAME).first()).toBeVisible()
      await page.goto(`/vendor/contracts/${contractId}`)
      await expect(page.getByRole("heading", { level: 1, name: CONTRACT_NAME })).toBeVisible()
      await expect(page.getByRole("combobox", { name: "Contract division" })).toContainText(
        "Instruments",
      )
    })
  })
})
