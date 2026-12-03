import { test, expect } from "../support/test"
import { facilityIdByName, scalar, vendorIdByName, withDb } from "../support/db"

const FACILITY = "Lighthouse Surgical Center"
const VENDOR = "Arthrex"
const CONTRACT = "Arthrex Arthroscopy - Lighthouse"
const CONTRACT_SKU = "ART-SL55-001"
const CONTRACT_PRICE = "$357.00"
const EXCEPTION_SKU = "e2e-PO-EXC-001"
const NOTE = "e2e po-contract-lines"
const LOAD = 20_000

async function cleanupFacilityPOs() {
  await withDb(async (c) => {
    await c.query(
      `delete from audit_log where "entityType" = 'purchaseOrder'
         and "entityId" in (select id from purchase_order where notes = $1)`,
      [NOTE],
    )
    await c.query(`delete from purchase_order where notes = $1`, [NOTE])
  })
}

async function draftRow() {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select po.id, po."poNumber", po.status, po."isOffContract", c.name as contract
         from purchase_order po left join contract c on c.id = po."contractId"
        where po.notes = $1`,
      [NOTE],
    )
    return rows as {
      id: string
      poNumber: string
      status: string
      isOffContract: boolean
      contract: string | null
    }[]
  })
}

async function lineRows(poId: string) {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select li."vendorItemNo", li.quantity, li."isOffContract", li."inventoryDescription",
              c.name as contract
         from po_line_item li left join contract c on c.id = li."contractId"
        where li."purchaseOrderId" = $1
        order by li."vendorItemNo"`,
      [poId],
    )
    return rows as {
      vendorItemNo: string | null
      quantity: number
      isOffContract: boolean
      inventoryDescription: string
      contract: string | null
    }[]
  })
}

test.describe("facility purchase order — contract lines", () => {
  test.describe.configure({ mode: "serial" })
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test.beforeAll(cleanupFacilityPOs)
  test.afterAll(cleanupFacilityPOs)

  test("a contract SKU found by search is added on-contract at the contract price", async ({
    page,
  }) => {
    await page.goto("/dashboard/purchase-orders")
    await page.getByRole("button", { name: /New PO|Create PO/ }).first().click()

    const dialog = page.getByRole("dialog", { name: "Create Bill Only PO" })
    await expect(dialog).toBeVisible({ timeout: LOAD })

    await dialog.getByRole("combobox", { name: "Vendor" }).click()
    await page.getByRole("option", { name: VENDOR, exact: true }).click()

    await dialog.getByLabel("Search products").fill(CONTRACT_SKU)
    const result = dialog.getByRole("button", {
      name: new RegExp(`^Select ${CONTRACT_SKU} `),
    })
    await expect(result).toBeVisible({ timeout: LOAD })
    await expect(result).toContainText(CONTRACT)
    await expect(result).toContainText(CONTRACT_PRICE)
    await result.click()
    await dialog.getByRole("button", { name: "Add selected product" }).click()

    const contractLine = dialog.getByRole("row").filter({ hasText: CONTRACT_SKU })
    await expect(contractLine).toContainText(CONTRACT)
    await expect(contractLine).not.toContainText("Off-contract")
    await expect(contractLine).not.toContainText("(Exception)")
    await expect(contractLine).toContainText(CONTRACT_PRICE)

    await dialog.getByRole("button", { name: "Add Exception", exact: true }).click()
    await dialog.getByPlaceholder("e.g., CUSTOM-001").fill(EXCEPTION_SKU)
    await dialog.getByPlaceholder("e.g., Custom Implant Kit").fill("e2e custom tray")
    await dialog.getByPlaceholder("0.00").fill("150")
    await dialog.getByRole("button", { name: "Add Exception Item" }).click()

    const exceptionLine = dialog.getByRole("row").filter({ hasText: EXCEPTION_SKU })
    await expect(exceptionLine).toContainText("Off-contract")
    await expect(exceptionLine).not.toContainText("(Exception)")
    await expect(dialog.getByText("2 items added")).toBeVisible()
    await expect(dialog.getByText("$507.00")).toBeVisible()

    await dialog.getByPlaceholder("Internal notes (not sent to vendor)").fill(NOTE)
    await dialog.getByRole("button", { name: "Save as Draft" }).click()
    await expect(dialog).toBeHidden({ timeout: LOAD })

    const [po] = await draftRow()
    expect(po, "the draft PO was not written").toBeTruthy()
    expect(po.status).toBe("draft")
    expect(po.contract).toBe(CONTRACT)
    expect(po.isOffContract).toBe(false)

    expect(await lineRows(po.id)).toEqual([
      {
        vendorItemNo: CONTRACT_SKU,
        quantity: 1,
        isOffContract: false,
        inventoryDescription: "SwiveLock Anchor 5.5mm",
        contract: CONTRACT,
      },
      {
        vendorItemNo: EXCEPTION_SKU,
        quantity: 1,
        isOffContract: true,
        inventoryDescription: "e2e custom tray",
        contract: null,
      },
    ])

    const row = page.getByRole("row").filter({ hasText: po.poNumber })
    await expect(row).toBeVisible({ timeout: LOAD })
    await expect(row).toContainText(CONTRACT)
    await expect(row).toContainText("2 items")
    await expect(row).toContainText("$507.00")
  })

  test("scanning the contract SKU in another case adds it on-contract", async ({ page }) => {
    await page.goto("/dashboard/purchase-orders")
    await page.getByRole("button", { name: /New PO|Create PO/ }).first().click()
    const dialog = page.getByRole("dialog", { name: "Create Bill Only PO" })
    await dialog.getByRole("combobox", { name: "Vendor" }).click()
    await page.getByRole("option", { name: VENDOR, exact: true }).click()

    await dialog.getByRole("button", { name: "Scan Barcode" }).click()
    await dialog.getByLabel("Scan or enter item number").fill(CONTRACT_SKU.toLowerCase())
    await dialog.getByRole("button", { name: "Lookup" }).click()

    const line = dialog.getByRole("row").filter({ hasText: CONTRACT_SKU })
    await expect(line).toBeVisible({ timeout: LOAD })
    await expect(line).toContainText(CONTRACT)
    await expect(line).toContainText(CONTRACT_PRICE)
    await expect(dialog.getByText("1 item added")).toBeVisible()
  })

  test("scanning an item priced on several contracts asks which contract to use", async ({ page }) => {
    await page.goto("/dashboard/purchase-orders")
    await page.getByRole("button", { name: /New PO|Create PO/ }).first().click()
    const dialog = page.getByRole("dialog", { name: "Create Bill Only PO" })
    await dialog.getByRole("combobox", { name: "Vendor" }).click()
    await page.getByRole("option", { name: "Stryker", exact: true }).click()

    const sku = "STK-NTA-001"
    const pricedOn = await withDb(async (c) => {
      const { rows } = await c.query(
        `select count(distinct cp."contractId")::int as n from contract_pricing cp
           join contract k on k.id = cp."contractId"
          where lower(cp."vendorItemNo") = lower($1)
            and k."effectiveDate" <= now() and k."expirationDate" >= now()
            and (k."facilityId" = $2 or exists (
              select 1 from contract_facility cf where cf."contractId" = k.id and cf."facilityId" = $2))`,
        [sku, await facilityIdByName(FACILITY)],
      )
      return (rows[0] as { n: number }).n
    })
    test.skip(pricedOn < 2, `${sku} is priced on ${pricedOn} contract(s) in this dataset`)

    await dialog.getByRole("button", { name: "Scan Barcode" }).click()
    await dialog.getByLabel("Scan or enter item number").fill(sku)
    await dialog.getByRole("button", { name: "Lookup" }).click()

    await expect(page.getByText("Choose a contract")).toBeVisible({ timeout: LOAD })
    await expect(dialog.getByRole("row").filter({ hasText: sku })).toHaveCount(0)
    const options = dialog.getByRole("button", { name: new RegExp(`^Select ${sku} `) })
    await expect(options.first()).toBeVisible({ timeout: LOAD })
    expect(await options.count()).toBeGreaterThanOrEqual(2)
  })

  test("Edit Draft changes the lines, and the detail page shows the contract per line", async ({
    page,
  }) => {
    const [po] = await draftRow()
    await page.goto("/dashboard/purchase-orders")

    await page.getByRole("button", { name: `Actions for ${po.poNumber}` }).click()
    await page.getByRole("menuitem", { name: "Edit Draft" }).click()

    const dialog = page.getByRole("dialog", { name: `Edit Draft ${po.poNumber}` })
    await expect(dialog).toBeVisible({ timeout: LOAD })
    await expect(dialog.getByRole("combobox", { name: "Vendor" })).toBeDisabled()
    await dialog.getByLabel(`Quantity for ${CONTRACT_SKU}`).fill("4")
    await dialog.getByRole("button", { name: `Remove ${EXCEPTION_SKU}` }).click()
    await dialog.getByRole("button", { name: "Save Draft" }).click()
    await expect(dialog).toBeHidden({ timeout: LOAD })

    const lines = await lineRows(po.id)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      vendorItemNo: CONTRACT_SKU,
      quantity: 4,
      isOffContract: false,
      contract: CONTRACT,
    })
    expect(
      Number(await scalar(`select "totalCost" from purchase_order where id = $1`, [po.id])),
    ).toBe(1428)
    expect(
      await scalar<number>(
        `select count(*)::int from audit_log where "entityId" = $1 and action = 'purchaseOrder.updated'`,
        [po.id],
      ),
    ).toBe(1)

    await page.goto(`/dashboard/purchase-orders/${po.id}`)
    const main = page.getByRole("main").last()
    await expect(main.getByText("Line Items (1)")).toBeVisible({ timeout: LOAD })
    const detailLine = main.getByRole("row").filter({ hasText: CONTRACT_SKU })
    await expect(detailLine).toContainText(CONTRACT)
    await expect(detailLine).toContainText("$1,428.00")
    await expect(main.getByRole("button", { name: "Edit Draft" })).toBeVisible()
    await expect(main.getByRole("button", { name: "Send to Vendor" })).toBeVisible()
    await expect(main.getByRole("button", { name: "Cancel PO" })).toBeVisible()
  })

  test("cancelling asks for confirmation and the cancelled PO leaves the totals", async ({
    page,
  }) => {
    const [po] = await draftRow()
    const facilityId = await facilityIdByName(FACILITY)
    const liveCount = () =>
      scalar<number>(
        `select count(*)::int from purchase_order where "facilityId" = $1 and status <> 'cancelled'`,
        [facilityId],
      )
    const before = await liveCount()

    await page.goto(`/dashboard/purchase-orders/${po.id}`)
    const main = page.getByRole("main").last()
    await main.getByRole("button", { name: "Cancel PO" }).click()

    const confirm = page.getByRole("alertdialog")
    await expect(confirm).toContainText("Cancel this purchase order?")
    await confirm.getByRole("button", { name: "Keep as is" }).click()
    await expect(confirm).toBeHidden()
    expect(await scalar(`select status from purchase_order where id = $1`, [po.id])).toBe("draft")

    await main.getByRole("button", { name: "Cancel PO" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel PO" }).click()
    await expect
      .poll(() => scalar(`select status from purchase_order where id = $1`, [po.id]), {
        timeout: LOAD,
      })
      .toBe("cancelled")
    await expect(main.getByRole("button", { name: "Edit Draft" })).toHaveCount(0)

    await page.goto("/dashboard/purchase-orders")
    const hero = page.getByRole("main").last()
    await expect(hero.getByText("Excludes cancelled orders")).toBeVisible({ timeout: LOAD })
    const orders = before - 1
    await expect(
      hero.getByRole("heading", {
        name: new RegExp(`^${orders} ${orders === 1 ? "order" : "orders"}\\b`),
      }),
    ).toBeVisible({ timeout: LOAD })
  })
})

test.describe("vendor purchase order — type, item number and contract", () => {
  test.describe.configure({ mode: "serial" })
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  const SKU = "STK-NTA-001"
  let startedAt = new Date()

  async function createdPOs() {
    const facilityId = await facilityIdByName(FACILITY)
    const vendorId = await vendorIdByName("Stryker")
    return withDb(async (c) => {
      const { rows } = await c.query(
        `select id, "poNumber", "poType", "contractId", "isOffContract" from purchase_order
          where "facilityId" = $1 and "vendorId" = $2 and "poType" = 'emergency'
            and "createdAt" >= $3`,
        [facilityId, vendorId, startedAt],
      )
      return rows as {
        id: string
        poNumber: string
        poType: string
        contractId: string | null
        isOffContract: boolean
      }[]
    })
  }

  async function cleanup() {
    const ids = (await createdPOs()).map((r) => r.id)
    if (ids.length === 0) return
    await withDb(async (c) => {
      await c.query(
        `delete from audit_log where "entityType" = 'purchaseOrder' and "entityId" = any($1)`,
        [ids],
      )
      await c.query(`delete from purchase_order where id = any($1)`, [ids])
    })
  }

  test.beforeAll(() => {
    startedAt = new Date(Date.now() - 5_000)
  })
  test.afterAll(cleanup)

  test("a vendor PO saves its type, links the line and shows the item number to both sides", async ({
    page,
    browser,
  }) => {
    await page.goto("/vendor/purchase-orders")
    await page.getByRole("button", { name: "Add PO" }).click()
    const dialog = page.getByRole("dialog", { name: "Create Purchase Order" })
    await expect(dialog).toBeVisible({ timeout: LOAD })

    await dialog.getByRole("combobox", { name: "Facility" }).click()
    await page.getByRole("option", { name: FACILITY, exact: true }).click()
    await dialog.getByRole("combobox", { name: "PO type" }).click()
    await page.getByRole("option", { name: "Emergency", exact: true }).click()
    await dialog.getByLabel("PO Date *").fill(new Date().toISOString().slice(0, 10))

    await expect(dialog.getByText(/Showing [1-9]\d* contract and catalog products/)).toBeVisible({
      timeout: LOAD,
    })
    await dialog.getByPlaceholder("Search products by name, SKU, or category...").fill(SKU)
    const product = dialog.getByRole("button", { name: new RegExp(`^${SKU} `) }).first()
    await expect(product).toBeVisible({ timeout: LOAD })
    await expect(product).not.toContainText("Off-contract")
    await product.click()
    await dialog.getByRole("button", { name: "Add Selected Product" }).click()

    const line = dialog.getByRole("row").filter({ hasText: SKU })
    await expect(line).toBeVisible()
    await expect(line).not.toContainText("Off-contract")
    await dialog.getByRole("button", { name: "Create Purchase Order" }).click()
    await expect(dialog).toBeHidden({ timeout: LOAD })

    const [po] = await createdPOs()
    expect(po, "the vendor PO was not written").toBeTruthy()
    expect(po.poType).toBe("emergency")
    expect(po.isOffContract).toBe(false)
    expect(po.contractId).not.toBeNull()

    const stored = await withDb(async (c) => {
      const { rows } = await c.query(
        `select sku, "vendorItemNo", "isOffContract", "contractId" from po_line_item where "purchaseOrderId" = $1`,
        [po.id],
      )
      return rows as {
        sku: string | null
        vendorItemNo: string | null
        isOffContract: boolean
        contractId: string | null
      }[]
    })
    expect(stored).toEqual([
      { sku: SKU, vendorItemNo: SKU, isOffContract: false, contractId: po.contractId },
    ])
    expect(
      await scalar<number>(
        `select count(*)::int from audit_log where "entityId" = $1 and action = 'purchaseOrder.created'`,
        [po.id],
      ),
    ).toBe(1)

    const row = page.getByRole("row").filter({ hasText: po.poNumber })
    await expect(row).toBeVisible({ timeout: LOAD })
    await expect(row).toContainText("Emergency")
    await expect(row).toContainText("1 item")
    await row.getByRole("button", { name: `Actions for ${po.poNumber}` }).click()
    await page.getByRole("menuitem", { name: "View Details" }).click()
    const view = page.getByRole("dialog", { name: "Purchase Order Details" })
    await expect(view.getByText("Line Items (1 item)")).toBeVisible({ timeout: LOAD })
    await expect(view.getByRole("row").filter({ hasText: SKU })).toContainText(
      "Navigation Tracking Array",
    )

    const facilityContext = await browser.newContext({
      storageState: "tests/e2e/.auth/facility.json",
    })
    try {
      const facilityPage = await facilityContext.newPage()
      await facilityPage.goto(`/dashboard/purchase-orders/${po.id}`)
      const main = facilityPage.getByRole("main").last()
      const facilityLine = main.getByRole("row").filter({ hasText: "Navigation Tracking Array" })
      await expect(facilityLine).toBeVisible({ timeout: LOAD })
      await expect(facilityLine).toContainText(SKU)
      await expect(facilityLine).not.toContainText("Off-contract")
      await expect(main.getByRole("button", { name: "Approve" })).toBeVisible()
    } finally {
      await facilityContext.close()
    }
  })

  test("the vendor acknowledges and fulfils a sent PO and the facility sees it", async ({
    page,
    browser,
  }) => {
    const [po] = await createdPOs()
    expect(po, "the vendor PO from the previous test is missing").toBeTruthy()

    const facilityContext = await browser.newContext({
      storageState: "tests/e2e/.auth/facility.json",
    })
    try {
      const facilityPage = await facilityContext.newPage()
      await facilityPage.goto(`/dashboard/purchase-orders/${po.id}`)
      const main = facilityPage.getByRole("main").last()
      await main.getByRole("button", { name: "Approve" }).click()
      await expect
        .poll(() => scalar(`select status from purchase_order where id = $1`, [po.id]), {
          timeout: LOAD,
        })
        .toBe("approved")
      await main.getByRole("button", { name: "Send to Vendor" }).click()
      await expect
        .poll(() => scalar(`select status from purchase_order where id = $1`, [po.id]), {
          timeout: LOAD,
        })
        .toBe("sent")
      await facilityPage.reload()
      await expect(main.getByText("Awaiting vendor")).toBeVisible({ timeout: LOAD })

      await page.goto("/vendor/purchase-orders")
      const row = page.getByRole("row").filter({ hasText: po.poNumber })
      await expect(row).toContainText("Awaiting vendor", { timeout: LOAD })
      await row.getByRole("button", { name: `Actions for ${po.poNumber}` }).click()
      await page.getByRole("menuitem", { name: "View Details" }).click()
      const view = page.getByRole("dialog", { name: "Purchase Order Details" })
      await view.getByRole("button", { name: "Acknowledge Order" }).click()
      await expect(view.getByText("Acknowledged", { exact: true })).toBeVisible({ timeout: LOAD })
      await view.getByRole("button", { name: "Mark All Shipped" }).click()
      await expect(view.getByText("Fulfilled", { exact: true })).toBeVisible({ timeout: LOAD })

      const stored = await withDb(async (c) => {
        const { rows } = await c.query(
          `select po."acknowledgedAt" is not null as acked, po."fulfillmentStatus",
                  bool_and(li."quantityFulfilled" = li.quantity) as all_shipped
             from purchase_order po join po_line_item li on li."purchaseOrderId" = po.id
            where po.id = $1 group by po.id`,
          [po.id],
        )
        return rows[0] as { acked: boolean; fulfillmentStatus: string; all_shipped: boolean }
      })
      expect(stored).toEqual({ acked: true, fulfillmentStatus: "fulfilled", all_shipped: true })
      expect(
        await scalar<number>(
          `select count(*)::int from audit_log where "entityId" = $1
             and action in ('purchaseOrder.acknowledged', 'purchaseOrder.fulfillmentUpdated')`,
          [po.id],
        ),
      ).toBe(2)

      await facilityPage.reload()
      await expect(main.getByText("Fulfilled", { exact: true })).toBeVisible({ timeout: LOAD })
      await expect(main.getByText("Vendor fulfilled")).toBeVisible()
      await expect(main.getByRole("button", { name: "Mark Completed" })).toBeVisible()
    } finally {
      await facilityContext.close()
    }
  })
})
