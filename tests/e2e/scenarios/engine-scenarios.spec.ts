import { test, expect } from "../../support/test"
import type { Page } from "@playwright/test"
import { facilityIdByName, withDb } from "../../support/db"
import { buildCsv, buildEdi810, buildXlsx, type CogFixtureRow, type Edi810Invoice } from "../../support/upload-fixtures"
import {
  FIXED_OPEN_QUARTER_EXPECTED,
  FIXED_PERFORMANCE_EXPECTED,
  SCENARIOS,
  SCENARIO_PO_PREFIX,
  cleanupScenarios,
  cogRowsFor,
  completedQuarters,
  contractIdFor,
  createScenarioFixtures,
  expectedTotal,
  rebatesFor,
  round2,
  scenario,
  scenarioCogMatrix,
  tierFromNotes,
  type Quarter,
  type Scenario,
} from "../../support/scenarios"

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
const XLSX_SCENARIOS = ["spend-cumulative", "spend-marginal", "fixed", "fixed-open-quarter", "volume-cumulative", "volume-marginal", "carve-out", "grouped"]
const CSV_SCENARIOS = ["market-share"]

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 })

test.use({ storageState: "tests/e2e/.auth/facility.json" })
test.describe.configure({ mode: "serial" })

let quarters: Quarter[] = []

test.beforeAll(async () => {
  quarters = completedQuarters(3)
  await cleanupScenarios()
  await createScenarioFixtures(SCENARIOS, quarters)
})

test.afterAll(async () => {
  await cleanupScenarios()
})

async function importCog(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, expectedRows: number) {
  await page.goto("/dashboard/cog-data")
  await page.getByRole("button", { name: "Import", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText(/Drop a CSV or Excel file/i)).toBeVisible({ timeout: 15_000 })
  await dialog.locator('input[type="file"]').setInputFiles(file)
  await dialog.getByRole("button", { name: "Next" }).click({ timeout: 60_000 })
  await dialog.getByRole("button", { name: "Next" }).click({ timeout: 30_000 })
  await dialog.getByRole("button", { name: /Continue to Preview/ }).click({ timeout: 60_000 })
  const importButton = dialog.getByRole("button", { name: /^Import [\d,]+ Records?$/ })
  await expect(importButton).toHaveText(`Import ${expectedRows} Records`)
  await importButton.click()
  await expect(dialog.getByText("Import Complete")).toBeVisible({ timeout: 240_000 })
}

async function persistedCog(rows: CogFixtureRow[]) {
  const facilityId = await facilityIdByName()
  return withDb(async (c) => {
    const { rows: got } = await c.query(
      `select r."poNumber" as po, r."vendorItemNo" as sku, r.quantity, r."unitCost"::float as "unitCost",
              r."extendedPrice"::float as extended, r."transactionDate"::date::text as date, v.name as vendor,
              r.category, r."matchStatus"::text as "matchStatus", r."contractId" as "contractId"
         from cog_record r left join vendor v on v.id = r."vendorId"
        where r."facilityId" = $1 and r."poNumber" = any($2::text[])
        order by r."poNumber"`,
      [facilityId, rows.map((r) => r.po)],
    )
    return got as {
      po: string
      sku: string
      quantity: number
      unitCost: number
      extended: number
      date: string
      vendor: string | null
      category: string | null
      matchStatus: string
      contractId: string | null
    }[]
  })
}

async function expectCogPersisted(rows: CogFixtureRow[]) {
  const saved = await persistedCog(rows)
  expect(saved, "every scenario COG row persisted once").toHaveLength(rows.length)
  const byPo = new Map(saved.map((r) => [r.po, r]))
  for (const r of rows) {
    const s = byPo.get(r.po)!
    expect(s.vendor, `${r.po} vendor`).toBe(r.vendor)
    expect(s.quantity, `${r.po} quantity`).toBe(r.quantity)
    expect(s.unitCost, `${r.po} unit cost`).toBeCloseTo(r.unitCost, 2)
    expect(s.extended, `${r.po} extended`).toBeCloseTo(round2(r.quantity * r.unitCost), 2)
    expect(s.date, `${r.po} date`).toBe(r.date.toISOString().slice(0, 10))
  }
  return saved
}

async function expectAccruals(s: Scenario) {
  const rows = await rebatesFor(contractIdFor(s))
  const engineRows = rows.filter((r) => r.notes.startsWith("[auto-"))
  const actual = engineRows.map((r) => ({ start: r.start, earned: r.earned, tier: tierFromNotes(r.notes) }))
  const expected = s.expected.map((e) => ({ start: quarters[e.quarter]!.iso, earned: round2(e.earned), tier: e.tier }))
  for (const e of expected) {
    const match = actual.filter((a) => a.start === e.start)
    if (e.earned === 0) {
      expect(match, `${s.key}: no $0 accrual row for the period starting ${e.start}`).toEqual([])
      continue
    }
    expect(match,`${s.key}: one accrual row for the period starting ${e.start} (actual ${JSON.stringify(actual)})`).toHaveLength(1)
    expect(match[0]!.earned, `${s.key}: earned for ${e.start}`).toBeCloseTo(e.earned, 2)
    if (e.tier !== null && match[0]!.tier !== null) {
      expect(match[0]!.tier, `${s.key}: tier for ${e.start}`).toBe(e.tier)
    }
  }
  const unexpected = actual.filter((a) => a.earned > 0 && !expected.some((e) => e.start === a.start))
  expect(unexpected, `${s.key}: no earned rows outside the expected periods`).toEqual([])
  expect(round2(engineRows.reduce((a, r) => a + r.earned, 0)), `${s.key}: lifetime earned`).toBeCloseTo(expectedTotal(s), 2)
  return engineRows
}

async function expectHeaderEarned(page: Page, s: Scenario) {
  await page.goto(`/dashboard/contracts/${contractIdFor(s)}`)
  const card = page.locator("div").filter({ has: page.getByText("Rebates Earned", { exact: true }) }).last()
  await expect(card.getByText(usd.format(expectedTotal(s)), { exact: true })).toBeVisible({ timeout: 30_000 })
}

test("styled COG .xlsx for eight scenario vendors persists exactly and re-accrues every covering contract", async ({ page }) => {
  test.setTimeout(300_000)
  const scenarios = XLSX_SCENARIOS.map(scenario)
  const rows = cogRowsFor(scenarios, quarters)
  const buffer = await buildXlsx(scenarioCogMatrix(rows), {
    titleRows: ["Lighthouse Surgical Center", "Scenario Purchases — Engine Verification"],
  })
  await importCog(page, { name: "scenario-cog.xlsx", mimeType: XLSX, buffer }, rows.length)
  const saved = await expectCogPersisted(rows)

  const carve = scenario("carve-out")
  const carveRows = saved.filter((r) => r.vendor === carve.vendor)
  const expectedStatus: Record<string, string> = { "CO-100": "on_contract", "CO-200": "on_contract", "co-100": "on_contract", "CO-999": "off_contract_item" }
  for (const r of carveRows) {
    expect(r.matchStatus, `carve-out COG ${r.sku} match status`).toBe(expectedStatus[r.sku])
  }

  for (const s of scenarios) {
    await expectAccruals(s)
  }
})

test("COG .csv for the market-share vendor and its rival accrues per-period share tiers", async ({ page }) => {
  test.setTimeout(240_000)
  const scenarios = CSV_SCENARIOS.map(scenario)
  const rows = cogRowsFor(scenarios, quarters)
  await importCog(page, { name: "scenario-share.csv", mimeType: "text/csv", buffer: buildCsv(scenarioCogMatrix(rows)) }, rows.length)
  await expectCogPersisted(rows)
  const s = scenario("market-share")
  const accruals = await expectAccruals(s)
  for (const e of s.expected) {
    const row = accruals.find((r) => r.start === quarters[e.quarter]!.iso)!
    expect(row.notes, `market share for ${quarters[e.quarter]!.iso}`).toContain(`currentMarketShare=${e.basis.toFixed(1)}%`)
  }
})

test("po_rebate: Recompute Earned Rebates on the Transactions tab books per-PO tier dollars", async ({ page }) => {
  test.setTimeout(120_000)
  const s = scenario("po-rebate")
  await page.goto(`/dashboard/contracts/${contractIdFor(s)}`)
  await page.getByRole("tab", { name: "Transactions" }).click()
  await page.getByRole("button", { name: "Recompute Earned Rebates" }).click()
  await expect(page.getByText(new RegExp(`\\$${expectedTotal(s).toLocaleString("en-US")} earned`))).toBeVisible({ timeout: 60_000 })
  await expectAccruals(s)
})

test("payment_rebate: EDI 810 invoices drive per-invoice tier dollars", async ({ page }) => {
  test.setTimeout(180_000)
  const s = scenario("payment-rebate")
  const invoices: Edi810Invoice[] = []
  for (const inv of s.invoices ?? []) {
    for (let k = 0; k < inv.count; k++) {
      const d = new Date(quarters[inv.quarter]!.mid)
      d.setUTCDate(d.getUTCDate() + k)
      invoices.push({
        invoiceNumber: `${SCENARIO_PO_PREFIX}INV-Q${inv.quarter}-${k}`,
        invoiceDate: d.toISOString().slice(0, 10),
        vendor: s.vendor,
        lines: [{ sku: `INV-${inv.quarter}-${k}`, description: "SCENARIO INVOICE LINE", quantity: 2, unitPrice: 150 }],
      })
    }
  }
  await page.goto("/dashboard/invoice-validation")
  await page.getByRole("button", { name: "Upload invoice" }).click()
  const dialog = page.getByRole("dialog").filter({ hasText: "Import New Invoices" })
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await dialog.getByRole("button", { name: /EDI Import/ }).click()
  await dialog.locator('input[accept=".edi,.x12,.810,.txt,.dat,text/plain"]').setInputFiles({
    name: "scenario-invoices.810",
    mimeType: "text/plain",
    buffer: buildEdi810(invoices),
  })
  for (const inv of invoices) await expect(dialog.getByText(inv.invoiceNumber)).toBeVisible({ timeout: 15_000 })
  await dialog.getByRole("button", { name: `Import ${invoices.length} Invoices` }).click()
  await expect(dialog).toBeHidden({ timeout: 60_000 })

  const saved = await withDb(async (c) => {
    const { rows } = await c.query(
      `select i."invoiceNumber" as number, i."invoiceDate"::date::text as date, v.name as vendor, i."totalInvoiceCost"::float as total
         from invoice i join vendor v on v.id = i."vendorId" where i."invoiceNumber" like $1 order by 1`,
      [`${SCENARIO_PO_PREFIX}INV-%`],
    )
    return rows as { number: string; date: string; vendor: string; total: number }[]
  })
  expect(saved.map((r) => r.number)).toEqual(invoices.map((i) => i.invoiceNumber).sort())
  for (const r of saved) {
    expect(r.vendor).toBe(s.vendor)
    expect(r.total).toBeCloseTo(300, 2)
  }
  await expect.poll(async () => round2((await rebatesFor(contractIdFor(s))).reduce((a, r) => a + r.earned, 0)), {
    message: "invoice import re-accrues the vendor's payment_rebate contract",
    timeout: 15_000,
  }).toBe(expectedTotal(s))

  await page.goto(`/dashboard/contracts/${contractIdFor(s)}`)
  await page.getByRole("tab", { name: "Transactions" }).click()
  await page.getByRole("button", { name: "Recompute Earned Rebates" }).click()
  await expect(page.getByText(new RegExp(`\\$${expectedTotal(s).toLocaleString("en-US")} earned`))).toBeVisible({ timeout: 60_000 })
  await expectAccruals(s)
})

for (const s of SCENARIOS) {
  test(`contract header Rebates Earned shows the hand-computed lifetime total: ${s.key}`, async ({ page }) => {
    test.setTimeout(90_000)
    await expectHeaderEarned(page, s)
  })
}

test("fixed_rebate performance card projects flat tier dollars, not spend × dollars", async ({ page }) => {
  test.setTimeout(90_000)
  const s = scenario("fixed")
  await page.goto(`/dashboard/contracts/${contractIdFor(s)}`)
  const value = (label: string) => page.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]")
  await expect(value("Rebate at current spend")).toHaveText(usd.format(FIXED_PERFORMANCE_EXPECTED.rebateAtCurrentSpend), { timeout: 30_000 })
  await expect(value("Max at top tier")).toHaveText(usd.format(FIXED_PERFORMANCE_EXPECTED.maxAtTopTier))
  await expect(value("Missed")).toHaveText(usd.format(FIXED_PERFORMANCE_EXPECTED.missed))
})

test("fixed_rebate open quarter: the performance card projects the tier the open-quarter spend reaches", async ({ page }) => {
  test.setTimeout(90_000)
  const s = scenario("fixed-open-quarter")
  await page.goto(`/dashboard/contracts/${contractIdFor(s)}`)
  const value = (label: string) => page.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]")
  await expect(value("Rebate at current spend")).toHaveText(usd.format(FIXED_OPEN_QUARTER_EXPECTED.rebateAtCurrentSpend), { timeout: 30_000 })
  await expect(value("Max at top tier")).toHaveText(usd.format(FIXED_OPEN_QUARTER_EXPECTED.maxAtTopTier))
  await expect(value("Missed")).toHaveText(usd.format(FIXED_OPEN_QUARTER_EXPECTED.missed))
  await expect(page.getByText("Additional spend to reach top tier:")).toContainText(
    usd.format(FIXED_OPEN_QUARTER_EXPECTED.additionalSpendForTopTier),
  )
  await page.getByRole("tab", { name: "Rebates & Tiers" }).click()
  await expect(page.getByText(new RegExp(`^Current: Tier ${FIXED_OPEN_QUARTER_EXPECTED.tier} · `))).toBeVisible({ timeout: 30_000 })
})

