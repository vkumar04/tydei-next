import { test, expect } from "../../support/test"
import type { Page } from "@playwright/test"
import { withDb } from "../../support/db"
import { buildXlsx } from "../../support/upload-fixtures"
import {
  CHUNKED_PRICING,
  SCENARIO_CATEGORY,
  chunkedPricingMatrix,
  chunkedPricingRows,
  expectedChunkedPricing,
  purgeRows,
} from "../../support/scenarios"

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
const VENDOR = "E2E Scn Chunked Pricing Vendor"
const CONTRACT = "E2E Scn Chunked Pricing Contract"
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

test.use({ storageState: "tests/e2e/.auth/facility.json" })

async function cleanup() {
  await withDb(async (c) => {
    const contracts = await c.query(`select id from contract where name = $1`, [CONTRACT])
    await purgeRows(c, "contract", contracts.rows.map((r: { id: string }) => r.id))
    const vendors = await c.query(`select id from vendor where name = $1`, [VENDOR])
    await purgeRows(c, "vendor", vendors.rows.map((r: { id: string }) => r.id))
    const categories = await c.query(`select id from product_category where name = $1`, [SCENARIO_CATEGORY])
    await purgeRows(c, "product_category", categories.rows.map((r: { id: string }) => r.id))
  })
}

async function pickDate(page: Page, trigger: string, date: Date) {
  await page.getByRole("button", { name: trigger }).click()
  const cal = page.getByRole("dialog")
  await cal.getByRole("combobox", { name: "Choose the Year" }).selectOption(String(date.getUTCFullYear()))
  await cal.getByRole("combobox", { name: "Choose the Month" }).selectOption(MONTHS[date.getUTCMonth()]!)
  const day = date.getUTCDate()
  const suffix = day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th"
  await cal
    .getByRole("button", { name: new RegExp(`${MONTH_NAMES[date.getUTCMonth()]} ${day}${suffix}, ${date.getUTCFullYear()}$`) })
    .click()
  if (await cal.isVisible()) await page.keyboard.press("Escape")
  await expect(cal).toBeHidden()
}

test.beforeAll(async () => {
  await cleanup()
  await withDb((c) => c.query(`insert into vendor (id, name, status, "updatedAt") values ('e2e-scn-v-chunked', $1, 'active', now())`, [VENDOR]))
})

test.afterAll(cleanup)

test("new contract with a 2,403-row pricing file: chunks append, cross-chunk duplicate SKUs keep the last row, unique key holds", async ({ page }) => {
  test.setTimeout(300_000)
  const rows = chunkedPricingRows()
  const expected = expectedChunkedPricing()
  expect(rows.length).toBeGreaterThan(CHUNKED_PRICING.chunkSize)
  expect(expected.size).toBe(CHUNKED_PRICING.uniqueItems)

  await page.goto("/dashboard/contracts/new")
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Upload Pricing File" }).click()
  await (await chooser).setFiles({
    name: "chunked-pricing.xlsx",
    mimeType: XLSX,
    buffer: await buildXlsx(chunkedPricingMatrix(rows), { titleRows: ["Chunked Pricing Agreement"] }),
  })
  const realign = page.getByRole("dialog", { name: "Realign Categories" })
  await realign.getByRole("button", { name: "Apply & Import" }).click({ timeout: 60_000 })
  await expect(page.getByText(`${rows.length} pricing items loaded`)).toBeVisible({ timeout: 30_000 })

  await page.getByPlaceholder("e.g., Arthrex2024").fill(CONTRACT)
  await page.getByRole("combobox").filter({ hasText: "Select vendor" }).click()
  await page.getByRole("option", { name: VENDOR, exact: true }).click()
  const year = new Date().getUTCFullYear()
  await pickDate(page, "Select start date", new Date(Date.UTC(year, 0, 1)))
  await pickDate(page, "Select end date", new Date(Date.UTC(year + 2, 11, 31)))
  await page.getByRole("button", { name: "Create Contract" }).click()

  const contractIdNow = () =>
    withDb(async (c) => (await c.query(`select id from contract where name = $1`, [CONTRACT])).rows[0]?.id as string | undefined)
  await expect.poll(contractIdNow, { timeout: 60_000 }).toBeTruthy()
  const contractId = (await contractIdNow())!
  const dates = await withDb(async (c) => (await c.query(`select "effectiveDate"::text as eff, "expirationDate"::text as exp from contract where id = $1`, [contractId])).rows[0] as { eff: string; exp: string })
  expect(dates).toEqual({ eff: `${year}-01-01`, exp: `${year + 2}-12-31` })

  await expect
    .poll(async () => withDb(async (c) => Number((await c.query(`select count(*) from contract_pricing where "contractId" = $1`, [contractId])).rows[0]!.count)), {
      timeout: 180_000,
      message: "contract_pricing row count after every chunk lands",
    })
    .toBe(CHUNKED_PRICING.uniqueItems)
  await expect(page).toHaveURL(/\/dashboard\/contracts\/(?!new)[^/]+$/, { timeout: 120_000 })

  const saved = await withDb(async (c) => {
    const { rows: r } = await c.query(
      `select "vendorItemNo" as sku, "unitPrice"::float as price from contract_pricing where "contractId" = $1`,
      [contractId],
    )
    return r as { sku: string; price: number }[]
  })
  const byKey = new Map<string, { sku: string; price: number }[]>()
  for (const r of saved) {
    const k = r.sku.trim().toUpperCase()
    byKey.set(k, [...(byKey.get(k) ?? []), r])
  }
  expect([...byKey.values()].filter((v) => v.length > 1), "no case-insensitive duplicate SKUs").toEqual([])
  for (const [key, want] of expected) {
    const got = byKey.get(key)?.[0]
    expect(got, `${key} persisted`).toBeDefined()
    expect(got!.sku, `${key} stored as the last occurrence's trimmed SKU`).toBe(want.sku)
    expect(got!.price, `${key} price is the last occurrence's`).toBeCloseTo(want.unitPrice, 2)
  }
})
