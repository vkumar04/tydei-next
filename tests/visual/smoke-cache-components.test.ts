import { test, expect, type Page } from "@playwright/test"
import { Client } from "pg"
import { databaseUrl } from "../support/db"

async function lookupIds(): Promise<Record<string, string | null>> {
  const client = new Client({ connectionString: databaseUrl() })
  await client.connect()
  try {
    const one = async (sql: string, params: unknown[] = []) => {
      const r = await client.query(sql, params)
      return (r.rows[0]?.id as string | undefined) ?? null
    }
    const facilityId = await one(
      `select id from facility where name = $1 limit 1`,
      ["Lighthouse Surgical Center"],
    )
    const vendorId = await one(`select id from vendor where name = $1 limit 1`, [
      "Stryker",
    ])
    return {
      facilityContractId: facilityId
        ? await one(`select id from contract where "facilityId" = $1 limit 1`, [facilityId])
        : null,
      bundleId: facilityId
        ? await one(
            `select b.id from tie_in_bundle b
               join contract c on c.id = b."primaryContractId"
              where c."facilityId" = $1 limit 1`,
            [facilityId],
          )
        : null,
      alertId: facilityId
        ? await one(`select id from alert where "facilityId" = $1 limit 1`, [facilityId])
        : null,
      invoiceId: facilityId
        ? await one(`select id from invoice where "facilityId" = $1 limit 1`, [facilityId])
        : null,
      purchaseOrderId: facilityId
        ? await one(`select id from purchase_order where "facilityId" = $1 limit 1`, [facilityId])
        : null,
      vendorContractId: vendorId
        ? await one(`select id from contract where "vendorId" = $1 limit 1`, [vendorId])
        : null,
      vendorPendingContractId: vendorId
        ? await one(`select id from pending_contract where "vendorId" = $1 limit 1`, [vendorId])
        : null,
    }
  } finally {
    await client.end()
  }
}

const STATE = {
  facility: "tests/visual/.auth/facility.json",
  vendor: "tests/visual/.auth/vendor.json",
  admin: "tests/visual/.auth/admin.json",
} as const

async function smoke(page: Page, route: string): Promise<void> {
  const response = await page.goto(route, { timeout: 30_000 })
  expect(response?.status()).toBeLessThan(500)
  const overlayCount = await page.locator("text=Application error").count()
  expect(overlayCount).toBe(0)
}

interface DynamicIds {
  facility: {
    contractId: string | null
    bundleId: string | null
    alertId: string | null
    invoiceId: string | null
    purchaseOrderId: string | null
  }
  vendor: {
    contractId: string | null
    pendingContractId: string | null
  }
}

const ids: DynamicIds = {
  facility: {
    contractId: null,
    bundleId: null,
    alertId: null,
    invoiceId: null,
    purchaseOrderId: null,
  },
  vendor: {
    contractId: null,
    pendingContractId: null,
  },
}

test.beforeAll(async () => {
  const found = await lookupIds()
  ids.facility.contractId = found.facilityContractId
  ids.facility.bundleId = found.bundleId
  ids.facility.alertId = found.alertId
  ids.facility.invoiceId = found.invoiceId
  ids.facility.purchaseOrderId = found.purchaseOrderId
  ids.vendor.contractId = found.vendorContractId
  ids.vendor.pendingContractId = found.vendorPendingContractId
})

const PUBLIC_ROUTES = [
  "/",
  "/login",
  "/sign-up",
  "/sign-up-success",
  "/no-organization",
  "/forgot-password",
  "/reset-password",
  "/error",
]

test.describe("public routes (no auth)", () => {
  for (const route of PUBLIC_ROUTES) {
    test(`public ${route} renders without 500`, async ({ page }) => {
      await smoke(page, route)
    })
  }
})

const FACILITY_STATIC = [
  "/dashboard",
  "/dashboard/ai-agent",
  "/dashboard/alerts",
  "/dashboard/analysis",
  "/dashboard/analysis/prospective",
  "/dashboard/case-costing",
  "/dashboard/case-costing/compare",
  "/dashboard/case-costing/reports",
  "/dashboard/cog-data",
  "/dashboard/contracts",
  "/dashboard/contracts/new",
  "/dashboard/contracts/bundles",
  "/dashboard/contracts/bundles/new",
  "/dashboard/invoice-validation",
  "/dashboard/purchase-orders",
  "/dashboard/purchase-orders/new",
  "/dashboard/rebate-optimizer",
  "/dashboard/renewals",
  "/dashboard/reports",
  "/dashboard/reports/compliance",
  "/dashboard/reports/price-discrepancy",
  "/dashboard/settings",
]

test.describe("facility static routes", () => {
  test.use({ storageState: STATE.facility })

  for (const route of FACILITY_STATIC) {
    test(`facility ${route} renders without 500`, async ({ page }) => {
      await smoke(page, route)
    })
  }
})

test.describe("facility dynamic routes", () => {
  test.use({ storageState: STATE.facility })

  test("contract detail [id]", async ({ page }) => {
    if (!ids.facility.contractId) test.skip(true, "no facility contract in seed")
    await smoke(page, `/dashboard/contracts/${ids.facility.contractId}`)
  })
  test("contract edit [id]/edit", async ({ page }) => {
    if (!ids.facility.contractId) test.skip(true, "no facility contract in seed")
    await smoke(page, `/dashboard/contracts/${ids.facility.contractId}/edit`)
  })
  test("contract terms [id]/terms", async ({ page }) => {
    if (!ids.facility.contractId) test.skip(true, "no facility contract in seed")
    await smoke(page, `/dashboard/contracts/${ids.facility.contractId}/terms`)
  })
  test("bundle detail [id]", async ({ page }) => {
    if (!ids.facility.bundleId) test.skip(true, "no bundle in seed")
    await smoke(page, `/dashboard/contracts/bundles/${ids.facility.bundleId}`)
  })
  test("bundle edit [id]/edit", async ({ page }) => {
    if (!ids.facility.bundleId) test.skip(true, "no bundle in seed")
    await smoke(page, `/dashboard/contracts/bundles/${ids.facility.bundleId}/edit`)
  })
  test("alert detail [id]", async ({ page }) => {
    if (!ids.facility.alertId) test.skip(true, "no alert in seed")
    await smoke(page, `/dashboard/alerts/${ids.facility.alertId}`)
  })
  test("invoice validation [id]", async ({ page }) => {
    if (!ids.facility.invoiceId) test.skip(true, "no invoice in seed")
    await smoke(page, `/dashboard/invoice-validation/${ids.facility.invoiceId}`)
  })
  test("purchase order detail [id]", async ({ page }) => {
    if (!ids.facility.purchaseOrderId) test.skip(true, "no PO in seed")
    await smoke(page, `/dashboard/purchase-orders/${ids.facility.purchaseOrderId}`)
  })
})

const VENDOR_STATIC = [
  "/vendor",
  "/vendor/ai-agent",
  "/vendor/alerts",
  "/vendor/contracts",
  "/vendor/contracts/new",
  "/vendor/dashboard",
  "/vendor/invoices",
  "/vendor/market-share",
  "/vendor/performance",
  "/vendor/prospective",
  "/vendor/purchase-orders",
  "/vendor/renewals",
  "/vendor/reports",
  "/vendor/settings",
]

test.describe("vendor static routes", () => {
  test.use({ storageState: STATE.vendor })

  for (const route of VENDOR_STATIC) {
    test(`vendor ${route} renders without 500`, async ({ page }) => {
      await smoke(page, route)
    })
  }
})

test.describe("vendor dynamic routes", () => {
  test.use({ storageState: STATE.vendor })

  test("vendor contract detail [id]", async ({ page }) => {
    if (!ids.vendor.contractId) test.skip(true, "no vendor contract in seed")
    await smoke(page, `/vendor/contracts/${ids.vendor.contractId}`)
  })
  test("vendor contract edit [id]/edit", async ({ page }) => {
    if (!ids.vendor.contractId) test.skip(true, "no vendor contract in seed")
    await smoke(page, `/vendor/contracts/${ids.vendor.contractId}/edit`)
  })
  test("vendor pending-contract edit [id]/edit", async ({ page }) => {
    if (!ids.vendor.pendingContractId) test.skip(true, "no pending contract in seed")
    await smoke(page, `/vendor/contracts/pending/${ids.vendor.pendingContractId}/edit`)
  })
})

const ADMIN_ROUTES = [
  "/admin",
  "/admin/billing",
  "/admin/dashboard",
  "/admin/facilities",
  "/admin/payor-contracts",
  "/admin/users",
  "/admin/vendors",
]

test.describe("admin routes", () => {
  test.use({ storageState: STATE.admin })

  for (const route of ADMIN_ROUTES) {
    test(`admin ${route} renders without 500`, async ({ page }) => {
      await smoke(page, route)
    })
  }
})
