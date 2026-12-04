import { test, expect } from "../support/test"
import type { Locator, Page } from "@playwright/test"
import { facilityIdByName, scalar, vendorIdForUser, withDb } from "../support/db"

test.use({ storageState: "tests/e2e/.auth/facility.json" })
test.describe.configure({ mode: "serial" })

const RUN = Date.now().toString(36).toUpperCase()
const VENDOR = `e2e InvVal Vendor ${RUN}`
const VENDOR_ID = `e2e-invval-ven-${RUN.toLowerCase()}`
const CONTRACT_MAIN = `e2e-invval-main-${RUN.toLowerCase()}`
const CONTRACT_SECOND = `e2e-invval-second-${RUN.toLowerCase()}`
const CONTRACT_SECOND_NAME = `e2e InvVal Second ${RUN}`
const PO_ID = `e2e-invval-po-${RUN.toLowerCase()}`
const PO_NUMBER = `E2E-INVVAL-PO-${RUN}`
const INV = `E2E-INVVAL-${RUN}`
const PLANTED = `${INV}-PLANTED`
const CLEAN = `${INV}-CLEAN`
const EDI = `${INV}-EDI`
const VND = `${INV}-VND`

const SKU = {
  overPo: `E2E-${RUN}-A`,
  box: `E2E-${RUN}-B`,
  priced: `E2E-${RUN}-C`,
  huge: `E2E-${RUN}-D`,
  twoContracts: `E2E-${RUN}-TWO`,
  offContract: `E2E-${RUN}-X`,
}

interface SavedLine {
  sku: string
  qty: number
  uom: string | null
  contractPrice: number | null
  variancePercent: number | null
  varianceAmount: number | null
  poExcessQuantity: number
  poExcessAmount: number
  flags: string[]
  pricingContractId: string | null
  isFlagged: boolean
}

async function invoiceId(invoiceNumber: string): Promise<string> {
  return scalar<string>(`select id from invoice where "invoiceNumber" = $1`, [invoiceNumber])
}

async function savedLines(invoiceNumber: string): Promise<Map<string, SavedLine>> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select l."vendorItemNo" as sku, l."invoiceQuantity" as qty, l.uom,
              l."contractPrice"::float as "contractPrice", l."variancePercent"::float as "variancePercent",
              l."varianceAmount"::float as "varianceAmount", l."poExcessQuantity", l."poExcessAmount"::float as "poExcessAmount",
              l."validationFlags" as flags, l."pricingContractId", l."isFlagged"
         from invoice_line_item l join invoice i on i.id = l."invoiceId"
        where i."invoiceNumber" = $1`,
      [invoiceNumber],
    )
    return new Map((rows as SavedLine[]).map((r) => [`${r.sku}:${r.qty}`, r]))
  })
}

async function pricingAlert(invoiceNumber: string): Promise<{ status: string; portalType: string; severity: string; description: string } | null> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select status, "portalType", severity, description from alert
        where "alertType" = 'pricing_error' and metadata->>'invoice_number' = $1`,
      [invoiceNumber],
    )
    return (rows[0] as { status: string; portalType: string; severity: string; description: string } | undefined) ?? null
  })
}

async function auditActions(id: string): Promise<string[]> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select action from audit_log where "entityType" = 'invoice' and "entityId" = $1 order by "createdAt"`,
      [id],
    )
    return rows.map((r: { action: string }) => r.action)
  })
}

async function cleanup() {
  await withDb(async (c) => {
    await c.query(`delete from alert where "alertType" = 'pricing_error' and metadata->>'invoice_number' like $1`, [`${INV}%`])
    await c.query(
      `delete from audit_log where "entityType" = 'invoice' and "entityId" in (select id from invoice where "invoiceNumber" like $1)`,
      [`${INV}%`],
    )
    await c.query(`delete from invoice where "invoiceNumber" like $1`, [`${INV}%`])
    await c.query(`delete from po_line_item where "purchaseOrderId" = $1`, [PO_ID])
    await c.query(`delete from purchase_order where id = $1`, [PO_ID])
    await c.query(`delete from contract_pricing where "contractId" in ($1, $2)`, [CONTRACT_MAIN, CONTRACT_SECOND])
    await c.query(`delete from contract where id in ($1, $2)`, [CONTRACT_MAIN, CONTRACT_SECOND])
    await c.query(`delete from vendor where id = $1`, [VENDOR_ID])
  })
}

async function createFixtures() {
  const facilityId = await facilityIdByName()
  await withDb(async (c) => {
    await c.query(`insert into vendor (id, name, status, "updatedAt") values ($1, $2, 'active', now())`, [VENDOR_ID, VENDOR])
    for (const [id, name] of [
      [CONTRACT_MAIN, `e2e InvVal Main ${RUN}`],
      [CONTRACT_SECOND, CONTRACT_SECOND_NAME],
    ]) {
      await c.query(
        `insert into contract (id, name, "vendorId", "facilityId", "contractType", status, "effectiveDate", "expirationDate", "updatedAt")
         values ($1, $2, $3, $4, 'usage', 'active', '2020-01-01', '2035-12-31', now())`,
        [id, name, VENDOR_ID, facilityId],
      )
    }
    const pricing: [string, string, number][] = [
      [CONTRACT_MAIN, SKU.overPo, 100],
      [CONTRACT_MAIN, SKU.box, 25],
      [CONTRACT_MAIN, SKU.priced, 50],
      [CONTRACT_MAIN, SKU.huge, 10],
      [CONTRACT_MAIN, SKU.twoContracts, 40],
      [CONTRACT_SECOND, SKU.twoContracts, 90],
    ]
    for (const [contractId, sku, price] of pricing) {
      await c.query(
        `insert into contract_pricing (id, "contractId", "vendorItemNo", description, "unitPrice") values ($1, $2, $3, $4, $5)`,
        [`${contractId}-${sku}`, contractId, sku, `e2e ${sku}`, price],
      )
    }
    await c.query(
      `insert into purchase_order (id, "poNumber", "facilityId", "vendorId", "orderDate", "totalCost", status, "updatedAt")
       values ($1, $2, $3, $4, '2026-11-01', 890, 'sent', now())`,
      [PO_ID, PO_NUMBER, facilityId, VENDOR_ID],
    )
    const poLines: [string, number, number, string | null][] = [
      [SKU.overPo, 5, 100, null],
      [SKU.box, 12, 25, null],
      [SKU.twoContracts, 1, 90, CONTRACT_SECOND],
    ]
    for (const [sku, qty, price, contractId] of poLines) {
      await c.query(
        `insert into po_line_item (id, "purchaseOrderId", "inventoryDescription", "vendorItemNo", quantity, "unitPrice", "extendedPrice", "contractId")
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [`${PO_ID}-${sku}`, PO_ID, `e2e ${sku}`, sku, qty, price, qty * price, contractId],
      )
    }
  })
}

async function openManualEntry(page: Page): Promise<Locator> {
  await page.goto("/dashboard/invoice-validation")
  await page.getByRole("button", { name: "Upload invoice" }).click()
  const dialog = page.getByRole("dialog").filter({ hasText: "Import New Invoices" })
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await dialog.getByRole("button", { name: /Manual Entry/ }).click()
  return dialog
}

async function fillHeader(page: Page, dialog: Locator, invoiceNumber: string, poNumber: string | null) {
  await dialog.locator("#invoiceNumber").fill(invoiceNumber)
  await dialog.locator("#invoiceDate").fill("2026-11-15")
  await dialog.getByRole("combobox").filter({ hasText: "Select vendor" }).click()
  await page.getByRole("option", { name: VENDOR, exact: true }).click()
  if (poNumber) await dialog.locator("#poNumber").fill(poNumber)
}

async function addLine(
  page: Page,
  dialog: Locator,
  line: { sku: string; qty: number; price: number; uom?: string },
) {
  await dialog.getByLabel("Item number").fill(line.sku)
  await dialog.getByPlaceholder("Product description").fill(`e2e ${line.sku}`)
  await dialog.getByLabel("Quantity").fill(String(line.qty))
  if (line.uom) {
    await dialog.getByRole("combobox", { name: "Unit of measure" }).click()
    await page.getByRole("option", { name: new RegExp(`^${line.uom} `) }).click()
  }
  await dialog.getByLabel("Unit price").fill(String(line.price))
  await dialog.getByRole("button", { name: "Add line item" }).click()
  await expect(dialog.getByRole("row").filter({ hasText: line.sku }).last()).toBeVisible()
}

function listRow(page: Page, invoiceNumber: string): Locator {
  return page.locator(`tr[data-invoice-number="${invoiceNumber}"]`).first()
}

function detailLine(page: Page, sku: string): Locator {
  return page.locator(`tr[data-item-no="${sku}"]`).first()
}

test.describe("Invoice validation flags planted problems end to end", () => {
  test.beforeAll(async () => {
    await cleanup()
    await createFixtures()
  })
  test.afterAll(cleanup)

  test("a correct invoice passes: no findings, list shows Match, no alert", async ({ page }) => {
    test.setTimeout(120_000)
    const dialog = await openManualEntry(page)
    await fillHeader(page, dialog, CLEAN, null)
    await addLine(page, dialog, { sku: SKU.priced, qty: 3, price: 50 })
    await addLine(page, dialog, { sku: SKU.huge, qty: 2, price: 10 })
    await dialog.getByRole("button", { name: "Import & Validate" }).click()
    await expect(page.getByText(`Invoice ${CLEAN} imported — no findings`)).toBeVisible({ timeout: 60_000 })
    await expect(dialog).toBeHidden()

    const lines = await savedLines(CLEAN)
    expect([...lines.values()].map((l) => l.flags)).toEqual([[], []])
    expect([...lines.values()].every((l) => l.varianceAmount === 0)).toBe(true)
    expect(await pricingAlert(CLEAN)).toBeNull()

    const row = listRow(page, CLEAN)
    await expect(row).toBeVisible({ timeout: 15_000 })
    await expect(row).toContainText("Match")
    await expect(row).toContainText("$170.00")
  })

  test("planted problems: over PO quantity, unit mismatch, price over contract, 1000%+ variance, off-contract, SKU on two contracts", async ({ page }) => {
    test.setTimeout(180_000)
    const dialog = await openManualEntry(page)
    await fillHeader(page, dialog, PLANTED, PO_NUMBER)
    await addLine(page, dialog, { sku: SKU.overPo, qty: 7, price: 100 })
    await addLine(page, dialog, { sku: SKU.box, qty: 1, price: 300, uom: "BX" })
    await addLine(page, dialog, { sku: SKU.priced, qty: 4, price: 55 })
    await addLine(page, dialog, { sku: SKU.huge, qty: 1, price: 155 })
    await addLine(page, dialog, { sku: SKU.twoContracts, qty: 1, price: 40 })
    await addLine(page, dialog, { sku: SKU.offContract, qty: 1, price: 80 })
    await dialog.getByRole("button", { name: "Import & Validate" }).click()
    await expect(page.getByText(`Invoice ${PLANTED} imported — 6 findings to review`)).toBeVisible({ timeout: 60_000 })

    const lines = await savedLines(PLANTED)
    expect(lines.get(`${SKU.overPo}:7`)).toMatchObject({
      flags: ["quantity_over_po"],
      contractPrice: 100,
      varianceAmount: 0,
      poExcessQuantity: 2,
      poExcessAmount: 200,
    })
    expect(lines.get(`${SKU.box}:1`)).toMatchObject({
      flags: ["uom_mismatch"],
      uom: "BX",
      contractPrice: 25,
      variancePercent: null,
      varianceAmount: 0,
      poExcessAmount: 0,
    })
    expect(lines.get(`${SKU.priced}:4`)).toMatchObject({
      flags: ["price_variance"],
      variancePercent: 10,
      varianceAmount: 20,
    })
    expect(lines.get(`${SKU.huge}:1`)).toMatchObject({
      flags: ["price_variance"],
      variancePercent: 1450,
      varianceAmount: 145,
    })
    expect(lines.get(`${SKU.twoContracts}:1`)).toMatchObject({
      flags: ["price_variance"],
      pricingContractId: CONTRACT_SECOND,
      contractPrice: 90,
      varianceAmount: -50,
    })
    expect(lines.get(`${SKU.offContract}:1`)).toMatchObject({
      flags: ["off_contract"],
      contractPrice: null,
      variancePercent: null,
      varianceAmount: null,
    })
    expect(await scalar<boolean>(`select "validatedAt" is not null from invoice where "invoiceNumber" = $1`, [PLANTED])).toBe(true)

    const alert = await pricingAlert(PLANTED)
    expect(alert).toMatchObject({ status: "new_alert", portalType: "facility", severity: "medium" })
    expect(alert!.description).toBe(
      `${VENDOR}: $165.00 over contract price; $50.00 under contract price; $200.00 over the PO quantity; $80.00 off-contract; unit-of-measure mismatch.`,
    )

    const row = listRow(page, PLANTED)
    await expect(row).toBeVisible({ timeout: 15_000 })
    await expect(row).not.toContainText("Match")
    await expect(row).toContainText("+$115.00")
    await expect(row).toContainText("$1,300.00")
    await expect(row).toContainText("Off-contract $80.00")
    await expect(row).toContainText("Over PO quantity $200.00")
    await expect(row).toContainText("Unit mismatch")

    await page.getByRole("tab", { name: /^Flagged Variances \(/ }).click()
    await expect(listRow(page, PLANTED)).toBeVisible()
    await expect(listRow(page, CLEAN)).toHaveCount(0)

    await listRow(page, PLANTED).getByRole("link", { name: `View invoice ${PLANTED}` }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/invoice-validation/${await invoiceId(PLANTED)}$`), { timeout: 30_000 })
    await expect(page.getByRole("heading", { name: `Invoice ${PLANTED}` })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText("6 findings", { exact: true })).toBeVisible()
    await expect(detailLine(page, SKU.box)).toContainText("True price variance $0.00")
    await expect(detailLine(page, SKU.box)).toContainText("invoice unit = 12 × contract unit")
    await expect(detailLine(page, SKU.overPo)).toContainText("Billed 2 more than the PO has left: ordered 5, 5 left after invoices entered earlier and earlier lines on this invoice. $200.00 over.")
    await expect(detailLine(page, SKU.offContract)).toContainText("Off-contract")
    await expect(detailLine(page, SKU.huge)).toContainText("+1450.0%")
    await expect(detailLine(page, SKU.twoContracts)).toContainText(CONTRACT_SECOND_NAME)
    await expect(detailLine(page, SKU.twoContracts)).toContainText("PO line's contract · also on 1 other contract")
  })

  test("a pricing change after validation is called out on the detail page until re-validated", async ({ page }) => {
    test.setTimeout(120_000)
    const id = await invoiceId(PLANTED)
    const setPrice = (price: number) =>
      withDb((c) =>
        c.query(`update contract_pricing set "unitPrice" = $1 where "contractId" = $2 and "vendorItemNo" = $3`, [
          price,
          CONTRACT_MAIN,
          SKU.priced,
        ]),
      )
    const stale = page.getByText("after this invoice was last validated", { exact: false }).first()

    await page.goto(`/dashboard/invoice-validation/${id}`)
    await expect(page.getByText("6 findings", { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(stale).toHaveCount(0)

    await setPrice(55)
    await page.goto(`/dashboard/invoice-validation/${id}`)
    await expect(stale).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText("5 findings", { exact: true })).toBeVisible()
    expect((await savedLines(PLANTED)).get(`${SKU.priced}:4`)).toMatchObject({ flags: ["price_variance"] })

    await page.getByRole("button", { name: "Re-validate" }).click()
    await expect(page.getByText("Re-validated — 5 findings")).toBeVisible({ timeout: 30_000 })
    await expect(stale).toHaveCount(0)
    expect((await savedLines(PLANTED)).get(`${SKU.priced}:4`)).toMatchObject({ flags: [], varianceAmount: 0 })

    await setPrice(50)
    await page.goto(`/dashboard/invoice-validation/${id}`)
    await expect(stale).toBeVisible({ timeout: 30_000 })
    await page.getByRole("button", { name: "Re-validate" }).click()
    await expect(page.getByText("Re-validated — 6 findings")).toBeVisible({ timeout: 30_000 })
    expect((await savedLines(PLANTED)).get(`${SKU.priced}:4`)).toMatchObject({
      flags: ["price_variance"],
      varianceAmount: 20,
    })
  })

  test("a line flag refreshes the detail page, is audited, and does not block approval", async ({ page }) => {
    test.setTimeout(120_000)
    const id = await invoiceId(PLANTED)
    await page.goto(`/dashboard/invoice-validation/${id}`)
    const line = detailLine(page, SKU.priced)
    await line.getByRole("button", { name: "Flag", exact: true }).click()
    const flagDialog = page.getByRole("dialog")
    await flagDialog.getByRole("textbox").fill("e2e price dispute")
    await flagDialog.getByRole("button", { name: "Flag Item" }).click()
    await expect(line.getByText("Flagged", { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(line).toContainText("e2e price dispute")
    await expect(page.getByRole("button", { name: "Approve" })).toBeEnabled()
    expect(await auditActions(id)).toContain("invoice.line_flagged")

    await line.getByRole("button", { name: "Resolve", exact: true }).click()
    await expect(line.getByRole("button", { name: "Flag", exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole("button", { name: "Approve" })).toBeEnabled()
    expect(await auditActions(id)).toContain("invoice.line_resolved")
  })

  test("an open dispute blocks approval; resolving it resolves the alert; then approve and mark paid", async ({ page }) => {
    test.setTimeout(180_000)
    const id = await invoiceId(PLANTED)
    await page.goto(`/dashboard/invoice-validation/${id}`)
    await page.getByRole("button", { name: "Flag as Disputed" }).click()
    const dispute = page.getByRole("dialog")
    await dispute.getByRole("textbox").fill("e2e invoice dispute")
    await dispute.getByRole("button", { name: /flag as disputed/i }).click()
    await expect(page.getByRole("button", { name: "Resolve Dispute" })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole("button", { name: "Approve" })).toBeDisabled()
    await expect(page.getByText("Resolve the open dispute before approving.")).toBeVisible()
    expect(await pricingAlert(PLANTED)).toMatchObject({ status: "new_alert" })

    await page.goto("/dashboard/invoice-validation")
    await expect(listRow(page, PLANTED)).toBeVisible({ timeout: 30_000 })
    await expect(listRow(page, PLANTED).getByRole("button", { name: `Approve invoice ${PLANTED}` })).toHaveCount(0)
    await expect(listRow(page, CLEAN).getByRole("button", { name: `Approve invoice ${CLEAN}` })).toBeVisible()

    await page.goto(`/dashboard/invoice-validation/${id}`)
    await page.getByRole("button", { name: "Resolve Dispute" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Mark Resolved" }).click()
    await expect(page.getByText("Dispute resolved")).toBeVisible({ timeout: 30_000 })
    await expect.poll(async () => (await pricingAlert(PLANTED))?.status, { timeout: 15_000 }).toBe("resolved")

    await page.getByRole("button", { name: "Approve" }).click()
    const ackApprove = page.getByRole("dialog").filter({ hasText: "Approve with open findings" })
    await expect(ackApprove.getByTestId("acknowledge-findings")).toContainText("Over PO quantity")
    await expect(ackApprove.getByTestId("acknowledge-findings")).not.toContainText("Price variance")
    await expect(ackApprove.getByRole("button", { name: "Acknowledge and approve" })).toBeDisabled()
    await ackApprove.getByLabel(/Why is it right to approve/).fill("e2e credit memo agreed")
    await ackApprove.getByRole("button", { name: "Acknowledge and approve" }).click()
    await expect(page.getByRole("button", { name: "Mark paid" })).toBeVisible({ timeout: 30_000 })
    expect(await scalar<string>(`select status from invoice where id = $1`, [id])).toBe("verified")
    await page.getByRole("button", { name: "Mark paid" }).click()
    const ackPay = page.getByRole("dialog").filter({ hasText: "Mark paid with open findings" })
    await ackPay.getByLabel(/Why is it right to pay/).fill("e2e paid net of credit")
    await ackPay.getByRole("button", { name: "Acknowledge and mark paid" }).click()
    await expect.poll(() => scalar<string>(`select status from invoice where id = $1`, [id]), { timeout: 30_000 }).toBe("paid")
    expect(await auditActions(id)).toEqual(
      expect.arrayContaining(["invoice.flagged_disputed", "invoice.dispute_resolved", "invoice.approved", "invoice.marked_paid"]),
    )
  })

  test("a duplicate and an unknown PO show the real message, not a redacted error", async ({ page }) => {
    test.setTimeout(120_000)
    const dialog = await openManualEntry(page)
    await fillHeader(page, dialog, CLEAN.toLowerCase(), null)
    await addLine(page, dialog, { sku: SKU.priced, qty: 1, price: 50 })
    await dialog.getByRole("button", { name: "Import & Validate" }).click()
    await expect(page.getByText(new RegExp(`Invoice ${CLEAN} from this vendor already exists`))).toBeVisible({ timeout: 60_000 })
    await expect(dialog).toBeVisible()

    await dialog.locator("#invoiceNumber").fill(`${INV}-NOPO`)
    await dialog.locator("#poNumber").fill("PO-99999-E2E")
    await dialog.getByRole("button", { name: "Import & Validate" }).click()
    await expect(page.getByText('Purchase order "PO-99999-E2E" was not found for this facility.', { exact: false })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText(/Minified React error|An error occurred in the Server Components render/)).toHaveCount(0)
    expect(await scalar<number>(`select count(*)::int from invoice where "invoiceNumber" in ($1, $2)`, [CLEAN.toLowerCase(), `${INV}-NOPO`])).toBe(0)
  })

  test("EDI: a credit stays negative, a TDS mismatch is flagged, an unknown PO is not dropped silently", async ({ page }) => {
    test.setTimeout(180_000)
    const edi =
      [
        "ISA*00*          *00*          *ZZ*SENDERID       *ZZ*RECEIVERID     *261007*1200*U*00401*000000101*0*P*>",
        "GS*IN*SENDERID*RECEIVERID*20261007*1200*101*X*004010",
        "ST*810*0001",
        `BIG*20261115*${EDI}**PO-99999-E2E`,
        `N1*VN*${VENDOR.toUpperCase()}`,
        `IT1*1*2*EA*50**VP*${SKU.priced}`,
        "PID*F****E2E PRICED",
        `IT1*2*-1*BX*10**VP*${SKU.huge}`,
        "PID*F****E2E CREDIT RETURN",
        "TDS*11000",
        "CTT*2",
        "SE*9*0001",
        "GE*1*101",
        "IEA*1*000000101",
      ].join("~\n") + "~\n"

    await page.goto("/dashboard/invoice-validation")
    await page.getByRole("button", { name: "Upload invoice" }).click()
    const dialog = page.getByRole("dialog").filter({ hasText: "Import New Invoices" })
    await dialog.getByRole("button", { name: /EDI Import/ }).click()
    await dialog.locator('input[accept=".edi,.x12,.810,.txt,.dat,text/plain"]').setInputFiles({
      name: `${EDI}.810`,
      mimeType: "text/plain",
      buffer: Buffer.from(edi),
    })
    await expect(dialog.getByText(EDI, { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByText("-1 (credit)")).toBeVisible()
    await expect(dialog.getByText(/Total mismatch: the file states \$110\.00 \(TDS\) but the lines add up to \$90\.00/)).toBeVisible()
    await expect(dialog.getByText(/Purchase order PO-99999-E2E was not found for this facility/)).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByRole("combobox").filter({ hasText: VENDOR })).toBeVisible()

    await dialog.getByRole("button", { name: "Import 1 Invoice" }).click()
    await expect(page.getByText(/Purchase order PO-99999-E2E on invoice .* was not found/)).toBeVisible({ timeout: 15_000 })
    expect(await scalar<number>(`select count(*)::int from invoice where "invoiceNumber" = $1`, [EDI])).toBe(0)

    await dialog.getByLabel("Import without a PO link").click()
    await dialog.getByRole("button", { name: "Import 1 Invoice" }).click()
    await expect(dialog).toBeHidden({ timeout: 60_000 })

    const saved = await withDb(async (c) => {
      const { rows } = await c.query(
        `select "totalInvoiceCost"::float as total, "statedTotal"::float as stated, "purchaseOrderId", "validationFlags" as flags
           from invoice where "invoiceNumber" = $1`,
        [EDI],
      )
      return rows[0] as { total: number; stated: number; purchaseOrderId: string | null; flags: string[] }
    })
    expect(saved).toEqual({ total: 90, stated: 110, purchaseOrderId: null, flags: ["total_mismatch"] })
    const lines = await savedLines(EDI)
    expect(lines.get(`${SKU.huge}:-1`)).toMatchObject({ qty: -1, uom: "BX", flags: [], varianceAmount: 0 })
    expect(lines.get(`${SKU.priced}:2`)).toMatchObject({ qty: 2, uom: "EA", flags: [] })

    const row = listRow(page, EDI)
    await expect(row).toBeVisible({ timeout: 15_000 })
    await expect(row).toContainText("Total mismatch")
    await expect(row).not.toContainText("Match")
  })

  test("a vendor-submitted invoice with lines is validated and approvable in the facility's Awaiting Review tab", async ({ page, browser, baseURL }) => {
    test.setTimeout(180_000)
    const stryker = await vendorIdForUser()
    const vendorContext = await browser.newContext({ storageState: "tests/e2e/.auth/vendor.json", baseURL })
    const vendorPage = await vendorContext.newPage()
    try {
      await vendorPage.goto("/vendor/invoices")
      await vendorPage.getByRole("button", { name: /new invoice|submit invoice/i }).first().click()
      const dialog = vendorPage.getByRole("dialog").filter({ hasText: "Submit New Invoice" })
      await expect(dialog).toBeVisible({ timeout: 15_000 })
      await dialog.locator("#invoice-number").fill(VND)
      await dialog.locator("#invoice-date").fill("2026-11-20")
      await dialog.locator("#facility-id").click()
      await vendorPage.getByRole("option", { name: "Lighthouse Surgical Center", exact: true }).click()
      await dialog.getByLabel("Item number").fill(SKU.offContract)
      await dialog.getByLabel("Description").fill("e2e vendor line")
      await dialog.getByLabel("Quantity").fill("2")
      await dialog.getByLabel("Unit price").fill("60")
      await dialog.getByRole("button", { name: "Add line" }).click()
      await dialog.getByRole("button", { name: "Submit Invoice" }).click()
      await expect(vendorPage.getByText(`Invoice ${VND} submitted`)).toBeVisible({ timeout: 60_000 })
      const vendorRow = vendorPage.getByRole("row").filter({ hasText: VND })
      await expect(vendorRow).toBeVisible({ timeout: 15_000 })
      await expect(vendorRow).toContainText("Submitted")
    } finally {
      await vendorContext.close()
    }

    const saved = await withDb(async (c) => {
      const { rows } = await c.query(
        `select status, "vendorId", "totalInvoiceCost"::float as total, "validatedAt" is not null as validated
           from invoice where "invoiceNumber" = $1`,
        [VND],
      )
      return rows[0] as { status: string; vendorId: string; total: number; validated: boolean }
    })
    expect(saved).toEqual({ status: "submitted", vendorId: stryker, total: 120, validated: true })
    expect((await savedLines(VND)).get(`${SKU.offContract}:2`)).toMatchObject({ flags: ["off_contract"] })

    await page.goto("/dashboard/invoice-validation")
    await expect(page.getByRole("tab", { name: /^Awaiting Review \(/ })).toHaveAttribute("data-state", "active")
    const row = listRow(page, VND)
    await expect(row).toBeVisible({ timeout: 30_000 })
    await expect(row).toContainText("Submitted")
    await expect(row).toContainText("Off-contract $120.00")
    await row.getByRole("button", { name: `Approve invoice ${VND}` }).click()
    const ack = page.getByRole("dialog").filter({ hasText: "Approve with open findings" })
    await expect(ack.getByTestId("acknowledge-findings")).toContainText("Off-contract")
    await ack.getByLabel(/Why is it right to approve/).fill("e2e spot buy approved")
    await ack.getByRole("button", { name: "Acknowledge and approve" }).click()
    await expect.poll(() => scalar<string>(`select status from invoice where "invoiceNumber" = $1`, [VND]), { timeout: 30_000 }).toBe("verified")

    const vendorAfter = await browser.newContext({ storageState: "tests/e2e/.auth/vendor.json", baseURL })
    const after = await vendorAfter.newPage()
    try {
      await after.goto("/vendor/invoices")
      const approvedRow = after.getByRole("row").filter({ hasText: VND })
      await expect(approvedRow).toContainText("Approved", { timeout: 30_000 })
      await after.getByRole("tab", { name: /Approved/ }).click()
      await expect(after.getByRole("row").filter({ hasText: VND })).toBeVisible()
    } finally {
      await vendorAfter.close()
    }
  })
})
