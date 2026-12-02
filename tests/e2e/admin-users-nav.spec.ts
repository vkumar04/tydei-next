import { test, expect } from "../support/test"

test.describe("admin sidebar navigation", () => {
  test.use({ storageState: "tests/e2e/.auth/admin.json" })

  test("platform admin can CLICK through to Users and stay there", async ({
    page,
  }) => {
    await page.goto("/admin/dashboard")
    await expect(page).toHaveURL(/\/admin\/dashboard/, { timeout: 20_000 })

    await page.getByRole("link", { name: "Users" }).first().click()

    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 20_000 })
    await page.waitForTimeout(6000)
    expect(page.url(), "bounced away from /admin/users after landing").toContain(
      "/admin/users",
    )
  })

  test("the Users page renders its content, not a redirect shell", async ({
    page,
  }) => {
    await page.goto("/admin/dashboard")
    await page.getByRole("link", { name: "Users" }).first().click()
    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 20_000 })
    await expect(page.getByRole("button", { name: /add user/i })).toBeVisible({
      timeout: 20_000,
    })
  })

  test("reloading /admin/users keeps you there", async ({ page }) => {
    await page.goto("/admin/users")
    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 20_000 })
    await page.reload()
    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 20_000 })
  })
})

test.describe("facility Super is not a platform admin", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })

  test("is redirected out of /admin/users (correct, deliberately pinned)", async ({
    page,
  }) => {
    await page.goto("/admin/users")
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })
    expect(page.url()).not.toContain("/admin")
  })
})
