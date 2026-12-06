import type { Page, Request } from "@playwright/test"
import { test, expect } from "../support/test"

async function countActionPostsOnLoad(page: Page, path: string): Promise<number> {
  await page.goto(path)
  await page.waitForLoadState("networkidle")
  let posts = 0
  const onRequest = (r: Request) => {
    if (r.method() === "POST" && r.headers()["next-action"]) posts++
  }
  page.on("request", onRequest)
  await page.reload()
  await page.waitForLoadState("networkidle")
  await page.waitForTimeout(1_500)
  page.off("request", onRequest)
  return posts
}

const facilityPages: Array<[string, number]> = [
  ["/dashboard/case-costing", 0],
  ["/dashboard/cog-data", 0],
  ["/dashboard/contracts", 0],
  ["/dashboard/contracts/bundles", 0],
  ["/dashboard/purchase-orders", 0],
  ["/dashboard/settings", 1],
  ["/dashboard/rebate-optimizer", 1],
  ["/dashboard/reports", 1],
]

const vendorPages: Array<[string, number]> = [
  ["/vendor/performance", 0],
  ["/vendor/dashboard", 0],
  ["/vendor/renewals", 0],
  ["/vendor/reports", 0],
  ["/vendor/settings", 1],
  ["/vendor/prospective", 1],
]

for (const [storageState, pages] of [
  ["tests/e2e/.auth/facility.json", facilityPages],
  ["tests/e2e/.auth/vendor.json", vendorPages],
] as const) {
  test.describe(`server prefetch ${storageState}`, () => {
    test.use({ storageState })

    for (const [path, budget] of pages) {
      test(`${path} hydrates mount queries from the server`, async ({ page }) => {
        const posts = await countActionPostsOnLoad(page, path)
        await expect(page.locator("main h1, main h2").first()).toBeVisible()
        await expect(page.getByText("Something went wrong")).toHaveCount(0)
        expect(posts).toBeLessThanOrEqual(budget)
      })
    }
  })
}
