import { test, expect } from "../support/test"
import {
  createScratchContract,
  deleteContract,
  facilityIdByName,
  scalar,
  withDb,
} from "../support/db"

test.use({ storageState: "tests/e2e/.auth/facility.json" })
test.describe.configure({ timeout: 90_000 })

const stamp = Date.now()

test.describe("case detail and payor link", () => {
  const caseId = `e2e-case-${stamp}`
  const foreignCaseId = `e2e-case-foreign-${stamp}`
  const payorId = `e2e-payor-${stamp}`

  test.beforeAll(async () => {
    const facilityId = await facilityIdByName()
    const otherFacilityId = await facilityIdByName("Lighthouse Community Hospital")
    await withDb(async (c) => {
      await c.query(
        `insert into payor_contract (id, "payorName", "facilityId", "contractNumber", "effectiveDate", "expirationDate", status, "cptRates")
         values ($1, $2, $3, $4, '2026-01-01', '2026-12-31', 'active', $5::jsonb)`,
        [payorId, `E2E Payor ${stamp}`, facilityId, `E2E-${stamp}`, JSON.stringify([{ cptCode: "99999", rate: 4321 }])],
      )
      for (const [id, fac] of [
        [caseId, facilityId],
        [foreignCaseId, otherFacilityId],
      ]) {
        await c.query(
          `insert into case_record (id, "caseNumber", "facilityId", "surgeonName", "dateOfSurgery", "primaryCptCode", "totalSpend", "updatedAt")
           values ($1, $2, $3, 'Dr. E2E', '2026-06-15', '99999', 1000, now())`,
          [id, `E2E-${id}`, fac],
        )
        await c.query(
          `insert into case_procedure (id, "caseId", "cptCode") values ($1, $2, '99999')`,
          [`${id}-p`, id],
        )
      }
    })
  })

  test.afterAll(async () => {
    await withDb(async (c) => {
      await c.query(`delete from case_record where id = any($1)`, [[caseId, foreignCaseId]])
      await c.query(`delete from payor_contract where id = $1`, [payorId])
    })
  })

  test("shows the priced case, links and clears its payor contract", async ({ page }) => {
    await page.goto(`/dashboard/case-costing/cases/${caseId}`)
    await expect(page.getByRole("heading", { name: `Case E2E-${caseId}` })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId("case-detail-spend")).toHaveText("$1,000")
    await expect(page.getByTestId("reimbursement-basis-badge").first()).toBeVisible()

    await page.getByRole("combobox", { name: "Payor contract for this case" }).click()
    await page.getByRole("option", { name: new RegExp(`E2E Payor ${stamp}`) }).click()
    await page.getByRole("button", { name: "Link contract" }).click()
    await expect(page.getByText("Case linked to the payor contract")).toBeVisible({ timeout: 20_000 })
    expect(
      await scalar<string>(
        `select "payorContractId" || '|' || "payorLinkSource" from case_record where id = $1`,
        [caseId],
      ),
    ).toBe(`${payorId}|manual`)
    await expect(page.getByTestId("case-payor-link-current")).toContainText(`E2E Payor ${stamp}`)
    await expect(page.getByTestId("case-detail-reimbursement")).toHaveText("$4,321")

    await page.getByRole("button", { name: "Clear link" }).click()
    await expect(page.getByText("Payor contract link cleared")).toBeVisible({ timeout: 20_000 })
    expect(
      await scalar<string | null>(`select "payorContractId" from case_record where id = $1`, [caseId]),
    ).toBeNull()
  })

  test("another facility's case is not found", async ({ page }) => {
    await page.goto(`/dashboard/case-costing/cases/${foreignCaseId}`)
    await expect(page.getByRole("heading", { name: `Case E2E-${foreignCaseId}` })).toHaveCount(0)
    await expect(page.getByText(/not found|could not be found|404/i).first()).toBeVisible({ timeout: 30_000 })
  })

  test("edits a payor contract's term from the manager", async ({ page }) => {
    await page.goto("/dashboard/case-costing?tab=payor-contracts")
    await page.getByRole("button", { name: `Edit term and status of E2E Payor ${stamp}` }).click({ timeout: 30_000 })
    await page.getByLabel("Expiration date").fill("2026-09-30")
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(page.getByText("Payor contract updated")).toBeVisible({ timeout: 20_000 })
    expect(
      await scalar<string>(`select "expirationDate"::text from payor_contract where id = $1`, [payorId]),
    ).toBe("2026-09-30")
  })
})

test.describe("tie-in capital link on the contract form", () => {
  let tieInId = ""
  let capitalId = ""

  test.beforeAll(async () => {
    tieInId = await createScratchContract(`Gaps TieIn ${stamp}`)
    capitalId = await createScratchContract(`Gaps Capital ${stamp}`)
    await withDb(async (c) => {
      await c.query(`update contract set "contractType" = 'tie_in' where id = $1`, [tieInId])
      await c.query(
        `insert into contract_capital_line_item (id, "contractId", description, "contractTotal", "termMonths", "updatedAt")
         values ($1, $2, 'E2E scanner', 12000, 12, now())`,
        [`${tieInId}-cap`, tieInId],
      )
      await c.query(`update contract set "contractType" = 'capital' where id = $1`, [capitalId])
    })
  })

  test.afterAll(async () => {
    await withDb(async (c) => {
      await c.query(`update contract set "tieInCapitalContractId" = null where id = $1`, [tieInId])
      await c.query(`delete from contract_capital_line_item where "contractId" = $1`, [tieInId])
      await c.query(`delete from contract_amortization_schedule where "contractId" = $1`, [tieInId]).catch(() => undefined)
    })
    if (tieInId) await deleteContract(tieInId)
    if (capitalId) await deleteContract(capitalId)
  })

  test("links a tie-in to the facility's same-vendor capital contract", async ({ page }) => {
    await page.goto(`/dashboard/contracts/${tieInId}/edit`)
    const card = page.getByTestId("tie-in-capital-link-card")
    await expect(card).toBeVisible({ timeout: 30_000 })
    await card.getByRole("combobox", { name: "Linked capital contract" }).click()
    await page.getByRole("option", { name: new RegExp(`Gaps Capital ${stamp}`) }).click()
    await expect(async () => {
      await page.getByRole("button", { name: "Save Changes" }).click()
      await expect(page.getByText("Contract updated successfully")).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await expect
      .poll(
        () => scalar<string | null>(`select "tieInCapitalContractId" from contract where id = $1`, [tieInId]),
        { timeout: 30_000 },
      )
      .toBe(capitalId)
  })
})

test.describe("alert mark unread", () => {
  const alertId = `e2e-alert-${stamp}`
  const title = `E2E unread ${stamp}`

  test.beforeAll(async () => {
    const facilityId = await facilityIdByName()
    await withDb((c) =>
      c.query(
        `insert into alert (id, "portalType", "alertType", title, severity, status, "facilityId", "readAt")
         values ($1, 'facility', 'compliance', $2, 'low', 'read', $3, now())`,
        [alertId, title, facilityId],
      ),
    )
  })

  test.afterAll(async () => {
    await withDb((c) => c.query(`delete from alert where id = $1`, [alertId]))
  })

  test("moves a read alert back to unread from the list", async ({ page }) => {
    await page.goto("/dashboard/alerts")
    await page.getByPlaceholder("Search alerts…").fill(title)
    await page.getByLabel(`Select alert ${title}`).click({ timeout: 30_000 })
    await page.getByRole("button", { name: "Mark unread" }).click()
    await expect(page.getByText("1 alert(s) marked unread")).toBeVisible({ timeout: 20_000 })
    expect(await scalar<string>(`select status::text from alert where id = $1`, [alertId])).toBe("new_alert")
  })
})

test.describe("read-only invite", () => {
  const email = `e2e-readonly-${stamp}@example.com`

  test.afterAll(async () => {
    await withDb((c) => c.query(`delete from invitation where email = $1`, [email]))
  })

  test("invites with read-only access by default and stores the tier", async ({ page }) => {
    await page.goto("/dashboard/settings")
    await page.getByRole("tab", { name: /members|team/i }).first().click()
    await page.getByRole("button", { name: "Invite Member", exact: true }).click()
    await page.getByLabel("Email").fill(email)
    await expect(page.getByRole("combobox", { name: "Access" })).toHaveText("User (read-only)")
    await page.getByRole("button", { name: "Send Invite" }).click()
    await expect
      .poll(
        () => scalar<string | null>(`select "accessTier"::text from invitation where email = $1`, [email]),
        { timeout: 30_000 },
      )
      .toBe("user")
  })
})
