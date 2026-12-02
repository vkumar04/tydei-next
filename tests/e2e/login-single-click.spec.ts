import { test, expect } from "../support/test"

const FACILITY = { email: "demo-facility@tydei.com", password: "demo-facility-2024" }
const ADMIN = { email: "demo-admin@tydei.com", password: "demo-admin-2024" }

async function signIn(
  page: import("@playwright/test").Page,
  who: { email: string; password: string },
) {
  await page.getByLabel("Email").fill(who.email)
  await page.getByLabel("Password").fill(who.password)
  await page.getByRole("button", { name: "Sign in" }).click()
}

test.describe("login", () => {
  test("a single click signs a facility user in and lands on the dashboard", async ({
    page,
  }) => {
    await page.goto("/login")
    await signIn(page, FACILITY)

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })
    expect(page.url()).not.toContain("/login")
  })

  test("a single click signs an admin in and the server routes them to /admin", async ({
    page,
  }) => {
    await page.goto("/login")
    await signIn(page, ADMIN)

    await expect(page).toHaveURL(/\/admin\/dashboard/, { timeout: 20_000 })
  })

  test("honours ?callbackUrl instead of always going to /dashboard", async ({
    page,
  }) => {
    await page.goto("/login?callbackUrl=%2Fdashboard%2Fcontracts")
    await signIn(page, FACILITY)

    await expect(page).toHaveURL(/\/dashboard\/contracts/, { timeout: 20_000 })
  })

  test("ignores an off-site callbackUrl (open-redirect guard)", async ({ page, baseURL }) => {
    await page.goto("/login?callbackUrl=https%3A%2F%2Fevil.example.com")
    await signIn(page, FACILITY)

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })
    expect(new URL(page.url()).host).toBe(new URL(baseURL!).host)
  })

  test("a protected page bounces to login and returns you there after sign-in", async ({
    page,
  }) => {
    await page.goto("/dashboard/contracts")
    await expect(page).toHaveURL(/\/login\?callbackUrl=/, { timeout: 20_000 })

    await signIn(page, FACILITY)
    await expect(page).toHaveURL(/\/dashboard\/contracts/, { timeout: 20_000 })
  })
})

test.describe("admin console access", () => {
  test("a facility Super is kept out of /admin/users", async ({ page }) => {
    await page.goto("/login")
    await signIn(page, FACILITY)
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })

    await page.goto("/admin/users")
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })
    expect(page.url()).not.toContain("/admin")
  })

  test("a platform admin reaches /admin/users", async ({ page }) => {
    await page.goto("/login")
    await signIn(page, ADMIN)
    await expect(page).toHaveURL(/\/admin\/dashboard/, { timeout: 20_000 })

    await page.goto("/admin/users")
    await expect(page).toHaveURL(/\/admin\/users/, { timeout: 20_000 })
  })
})
