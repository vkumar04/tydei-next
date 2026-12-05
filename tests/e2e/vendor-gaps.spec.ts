import { test, expect } from "../support/test"
import { scalar, vendorIdForUser, withDb } from "../support/db"

const PROPOSAL_ID = `e2e-withdraw-proposal-${Date.now()}`

async function primaryContract(vendorId: string): Promise<{ id: string; name: string }> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select id, name from contract
        where "vendorId" = $1 and "vendorDivisionId" is null
          and status in ('active', 'expiring') and "facilityId" is not null
        order by name limit 1`,
      [vendorId],
    )
    if (!rows[0]) throw new Error("no primary contract for the demo vendor — is the database seeded?")
    return rows[0] as { id: string; name: string }
  })
}

test.use({ storageState: "tests/e2e/.auth/vendor.json" })

test.describe.serial("vendor withdraws a pending change proposal", () => {
  let contractId = ""

  test.beforeAll(async () => {
    const vendorId = await vendorIdForUser()
    contractId = (await primaryContract(vendorId)).id
    await withDb((c) =>
      c.query(
        `insert into contract_change_proposal
           (id, "contractId", "vendorId", "vendorName", "facilityId", "facilityName",
            "proposalType", status, changes, "vendorMessage")
         select $1, ct.id, v.id, v.name, ct."facilityId", f.name,
                'term_change', 'pending', '[]'::jsonb, 'e2e withdraw me'
           from contract ct join vendor v on v.id = $3 left join facility f on f.id = ct."facilityId"
          where ct.id = $2`,
        [PROPOSAL_ID, contractId, vendorId],
      ),
    )
  })

  test.afterAll(async () => {
    await withDb((c) => c.query(`delete from contract_change_proposal where id = $1`, [PROPOSAL_ID]))
  })

  test("a read-only vendor user cannot withdraw", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "tests/e2e/.auth/vendor-user.json" })
    const page = await context.newPage()
    await page.goto(`/vendor/contracts/${contractId}`)
    await page.getByRole("tab", { name: "Amendments" }).click()
    const row = page.locator("div.rounded-lg.border").filter({ hasText: "e2e withdraw me" })
    await expect(row).toBeVisible()
    await expect(row.getByRole("button", { name: "Withdraw" })).toBeDisabled()
    await context.close()
  })

  test("withdraws through the confirm dialog", async ({ page }) => {
    await page.goto(`/vendor/contracts/${contractId}`)
    await page.getByRole("tab", { name: "Amendments" }).click()
    const row = page.locator("div.rounded-lg.border").filter({ hasText: "e2e withdraw me" })
    await expect(row).toBeVisible()

    await row.getByRole("button", { name: "Withdraw" }).click()
    const dialog = page.getByRole("dialog")
    await expect(dialog.getByText("Withdraw this change proposal?")).toBeVisible()
    await dialog.getByRole("button", { name: "Cancel" }).click()
    expect(
      await scalar<string>(`select status from contract_change_proposal where id = $1`, [PROPOSAL_ID]),
    ).toBe("pending")

    await row.getByRole("button", { name: "Withdraw" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click()
    await expect(page.getByText("Change proposal withdrawn")).toBeVisible()
    await expect.poll(() =>
      scalar<string>(`select status from contract_change_proposal where id = $1`, [PROPOSAL_ID]),
    ).toBe("withdrawn")
    await expect(row.getByText("withdrawn")).toBeVisible()
    await expect(row.getByRole("button", { name: "Withdraw" })).toHaveCount(0)
  })
})

test("vendor Reports Overview totals follow the contract picker", async ({ page }) => {
  const vendorId = await vendorIdForUser()
  const contract = await primaryContract(vendorId)

  await page.goto("/vendor/reports")
  const totalContracts = page
    .locator("div")
    .filter({ has: page.getByText("Total Contracts", { exact: true }) })
    .last()
  await expect(totalContracts).toBeVisible()
  await expect(page.getByTestId("vendor-overview-contract-scope")).toHaveCount(0)

  await page.getByRole("combobox").filter({ hasText: "All Contracts" }).click()
  await page.getByRole("option").filter({ hasText: contract.name }).first().click()
  await page.getByRole("tab", { name: "Overview" }).click()

  await expect(page.getByTestId("vendor-overview-contract-scope")).toContainText(contract.name)
  await expect(totalContracts.getByText("1", { exact: true })).toBeVisible()
})
