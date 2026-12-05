import { test, expect } from "../support/test"
import { createScratchContract, deleteContract, scalar } from "../support/db"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

test.describe("contract terms page save", () => {
  let contractId = ""

  test.beforeAll(async () => {
    contractId = await createScratchContract("Terms Page Save")
  })

  test.afterAll(async () => {
    if (contractId) await deleteContract(contractId)
  })

  test("refuses an unnamed term with a readable message, then saves with the contract dates prefilled on add", async ({ page }) => {
    await page.goto(`/dashboard/contracts/${contractId}/terms`)
    await page.getByRole("button", { name: "Edit Terms" }).click({ timeout: 20_000 })
    await page.getByRole("button", { name: "Add Term", exact: true }).click()
    await page.getByRole("button", { name: "Save", exact: true }).click()

    await expect(page.getByText("Term 1: Term name is required. Nothing was saved.")).toBeVisible()
    expect(
      await scalar<number>(`select count(*)::int from contract_term where "contractId" = $1`, [contractId]),
    ).toBe(0)

    const nameInput = page.getByPlaceholder("e.g., Spine Implant Rebate")
    if (!(await nameInput.isVisible())) await page.getByText("Unnamed Term").click()
    await nameInput.fill("E2E Terms Save")
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(page.getByText("Terms saved successfully")).toBeVisible({ timeout: 20_000 })

    const dates = await scalar<string>(
      `select "effectiveStart"::date::text || '|' || "effectiveEnd"::date::text from contract_term where "contractId" = $1`,
      [contractId],
    )
    expect(dates).toBe("2026-01-01|2028-12-31")
  })
})
