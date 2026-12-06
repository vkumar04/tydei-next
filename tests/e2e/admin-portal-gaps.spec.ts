import { test, expect } from "../support/test"
import { createScratchContract, deleteContract, facilityIdByName, scalar, vendorIdByName, withDb } from "../support/db"

test.describe.configure({ mode: "serial", timeout: 120_000 })

test.skip(
  Boolean(process.env.E2E_BASE_URL),
  "Writes payor rates, health systems, divisions and global mappings: local runs only, never against a deployed environment",
)

const SLOW = { timeout: 30_000 }

test.describe("admin portal: rate import, global mappings, health systems, divisions, audit log", () => {
  test.use({ storageState: "tests/e2e/.auth/admin.json" })

  test("F1 imports CPT rates from a CSV after a preview", async ({ page }) => {
    const facilityId = await facilityIdByName()
    const id = `e2e-pc-f1-${Date.now()}`
    const payorName = `e2e Payor F1 ${Date.now()}`
    await withDb((c) =>
      c.query(
        `insert into payor_contract (id, "payorName", "facilityId", "contractNumber", "effectiveDate", "expirationDate", "cptRates")
         values ($1, $2, $3, $4, '2026-01-01', '2027-12-31', $5::jsonb)`,
        [id, payorName, facilityId, `E2E-${Date.now()}`, JSON.stringify([{ cptCode: "29881", rate: 900 }])],
      ),
    )
    try {
      await page.goto("/admin/payor-contracts")
      await page.getByLabel("Search payor contracts").fill(payorName)
      await page.getByRole("button", { name: `Import rates for ${payorName}` }).click()
      const dialog = page.getByRole("dialog", { name: "Import CPT rates" })
      await expect(dialog).toBeVisible(SLOW)
      await dialog.getByLabel("Rate file").setInputFiles({
        name: "rates.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("CPT Code,Description,Rate\n29881,Knee scope,1200\n27447,Total knee,18000\n,bad,1\n"),
      })
      await dialog.getByRole("button", { name: "Preview" }).click()
      await expect(dialog.getByText(/2 rates read from rates\.csv: 1 new, 1 replacing/)).toBeVisible(SLOW)
      await expect(dialog.getByText("1 row skipped.")).toBeVisible(SLOW)
      await expect(dialog.getByText("Row 4: No CPT code")).toBeVisible(SLOW)
      await dialog.getByRole("button", { name: "Import 2 rates" }).click()
      await expect(page.getByText(/Rates imported: 1 added, 1 replaced\. The contract now has 2 rates\./)).toBeVisible(SLOW)
      const stored = await scalar<{ cptCode: string; rate: number }[]>(
        `select "cptRates" from payor_contract where id = $1`,
        [id],
      )
      expect(stored.map((r) => [r.cptCode, r.rate]).sort()).toEqual([
        ["27447", 18000],
        ["29881", 1200],
      ])
      const audits = await scalar<string>(
        `select count(*)::text from audit_log where action = 'payor_contract.rates_imported' and "entityId" = $1`,
        [id],
      )
      expect(audits).toBe("1")
    } finally {
      await withDb((c) => c.query(`delete from payor_contract where id = $1`, [id]))
    }
  })

  test("F2 adds and deletes a global category mapping", async ({ page }) => {
    const cog = `e2e cog F2 ${Date.now()}`
    try {
      await page.goto("/admin/categories")
      await page.getByRole("tab", { name: "Global mappings" }).click()
      await page.getByLabel("COG category").fill(cog)
      await page.getByLabel("Contract category").click()
      await page.getByRole("option", { name: "Arthroscopy", exact: true }).click()
      await page.getByRole("button", { name: "Add mapping" }).click()
      await expect(page.getByRole("cell", { name: cog, exact: true })).toBeVisible(SLOW)
      expect(
        await scalar<string>(
          `select "contractCategory" from category_mapping where "facilityId" is null and "cogCategory" = $1`,
          [cog],
        ),
      ).toBe("Arthroscopy")
      await page.getByRole("button", { name: `Delete mapping for ${cog}` }).click()
      await page.getByRole("dialog", { name: "Delete global mapping" }).getByRole("button", { name: /confirm|delete/i }).click()
      await expect(page.getByText("Global mapping deleted")).toBeVisible(SLOW)
      await expect(page.getByRole("cell", { name: cog, exact: true })).toHaveCount(0, SLOW)
      expect(
        await scalar<string>(
          `select count(*)::text from category_mapping where "cogCategory" = $1`,
          [cog],
        ),
      ).toBe("0")
    } finally {
      await withDb((c) => c.query(`delete from category_mapping where "cogCategory" = $1`, [cog]))
    }
  })

  test("F3 refuses to delete a health system with facilities and deletes an empty one", async ({ page }) => {
    const name = `e2e HS F3 ${Date.now()}`
    const id = `e2e-hs-f3-${Date.now()}`
    await withDb((c) => c.query(`insert into health_system (id, name) values ($1, $2)`, [id, name]))
    try {
      await page.goto("/admin/health-systems")
      await page.getByRole("button", { name: "Delete Lighthouse Health" }).click()
      const refuse = page.getByRole("dialog", { name: "Delete Health System" })
      await expect(refuse.getByText(/3 facilities still belong to it/)).toBeVisible(SLOW)
      await expect(refuse.getByLabel('Type "Lighthouse Health" to confirm')).toBeDisabled()
      await expect(refuse.getByRole("button", { name: "Delete" })).toBeDisabled()
      expect(await scalar<string>(`select count(*)::text from health_system where name = 'Lighthouse Health'`)).toBe("1")
      await refuse.getByRole("button", { name: "Cancel" }).click()

      await page.getByRole("button", { name: `Delete ${name}` }).click()
      const dialog = page.getByRole("dialog", { name: "Delete Health System" })
      const submit = dialog.getByRole("button", { name: "Delete" })
      await expect(submit).toBeDisabled()
      await dialog.getByLabel(`Type "${name}" to confirm`).fill(name)
      await submit.click()
      await expect(page.getByText(`Health system "${name}" deleted`)).toBeVisible(SLOW)
      expect(await scalar<string>(`select count(*)::text from health_system where id = $1`, [id])).toBe("0")
      expect(
        await scalar<string>(
          `select count(*)::text from audit_log where action = 'health_system.deleted' and "entityId" = $1`,
          [id],
        ),
      ).toBe("1")
    } finally {
      await withDb((c) => c.query(`delete from health_system where id = $1`, [id]))
    }
  })

  test("F4 adds, renames and deletes a vendor division; refuses one with a contract", async ({ page }) => {
    const vendorId = await vendorIdByName("Stryker")
    const stamp = Date.now()
    const divName = `e2e Div F4 ${stamp}`
    const code = `E2EF4${stamp}`
    let contractId: string | null = null
    try {
      await page.goto("/admin/vendors")
      await page.getByLabel("Search all vendors").fill("Stryker")
      await expect(page.getByText(/of 1 vendor matching/)).toBeVisible(SLOW)
      await expect(async () => {
        await page.getByRole("row", { name: /Stryker/ }).first().getByRole("button", { name: "Actions" }).click()
        await page.getByRole("menuitem", { name: "Manage divisions" }).click({ timeout: 2_000 })
      }).toPass(SLOW)
      const dialog = page.getByRole("dialog", { name: "Stryker divisions" })
      await expect(dialog.getByRole("cell", { name: "Joint Replacement", exact: true })).toBeVisible(SLOW)

      await dialog.getByLabel("Division name").fill(divName)
      await dialog.getByLabel("Code").fill(code)
      await dialog.getByRole("button", { name: "Add division" }).click()
      await expect(dialog.getByRole("cell", { name: divName, exact: true })).toBeVisible(SLOW)
      const divisionId = await scalar<string>(
        `select id from vendor_division where "vendorId" = $1 and code = $2`,
        [vendorId, code],
      )

      await dialog.getByRole("button", { name: `Rename ${divName}` }).click()
      await dialog.getByLabel(`New name for ${divName}`).fill(`${divName} renamed`)
      await dialog.getByRole("button", { name: "Save name" }).click()
      await expect(dialog.getByRole("cell", { name: `${divName} renamed`, exact: true })).toBeVisible(SLOW)
      expect(
        await scalar<string>(`select name from vendor_division where id = $1`, [divisionId]),
      ).toBe(`${divName} renamed`)

      contractId = await createScratchContract(`e2e F4 division contract ${stamp}`)
      await withDb((c) =>
        c.query(`update contract set "vendorDivisionId" = $1 where id = $2`, [divisionId, contractId]),
      )
      await dialog.getByRole("button", { name: `Delete ${divName} renamed` }).click()
      await page.getByRole("dialog", { name: "Delete division" }).getByRole("button", { name: /confirm|delete/i }).click()
      await expect(page.getByText(/Cannot delete a division that still has contracts/)).toBeVisible(SLOW)
      expect(await scalar<string>(`select count(*)::text from vendor_division where id = $1`, [divisionId])).toBe("1")

      await deleteContract(contractId)
      contractId = null
      await page.getByRole("dialog", { name: "Delete division" }).getByRole("button", { name: /confirm|delete/i }).click()
      await expect(page.getByText(`Division "${divName} renamed" deleted`)).toBeVisible(SLOW)
      expect(await scalar<string>(`select count(*)::text from vendor_division where id = $1`, [divisionId])).toBe("0")
      expect(
        await scalar<string>(
          `select count(*)::text from audit_log where "entityId" = $1 and action in ('vendor_division.created', 'vendor_division.renamed', 'vendor_division.deleted')`,
          [divisionId],
        ),
      ).toBe("3")
    } finally {
      if (contractId) await deleteContract(contractId)
      await withDb((c) => c.query(`delete from vendor_division where "vendorId" = $1 and code = $2`, [vendorId, code]))
    }
  })

  test("F5 audit log lists entries, filters by action and shows details collapsed", async ({ page }) => {
    await page.goto("/admin/audit-log")
    await expect(page.getByRole("heading", { name: "Audit Log" })).toBeVisible(SLOW)
    await page.getByLabel("Action").fill("health_system.deleted")
    await page.getByRole("button", { name: "Apply filters" }).click()
    const firstRow = page.getByRole("row").filter({ hasText: "health_system.deleted" }).first()
    await expect(firstRow).toBeVisible(SLOW)
    await expect(page.getByRole("row").filter({ hasText: "payor_contract.rates_imported" })).toHaveCount(0, SLOW)
    const summary = firstRow.getByText("Details")
    await expect(firstRow.getByText(/"name": "e2e HS F3/)).toBeHidden(SLOW)
    await summary.click()
    await expect(firstRow.getByText(/"name": "e2e HS F3/)).toBeVisible(SLOW)
  })

  test("the sidebar links to the audit log", async ({ page }) => {
    await page.goto("/admin/dashboard")
    await page.getByRole("link", { name: "Audit Log" }).first().click()
    await expect(page).toHaveURL(/\/admin\/audit-log/)
  })
})

test.describe("non-admins cannot open the audit log", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("a facility user is redirected away", async ({ page }) => {
    await page.goto("/admin/audit-log")
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })
    expect(page.url()).not.toContain("/admin")
  })
})
