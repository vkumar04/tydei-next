import { test, expect, type Page } from "@playwright/test"
import { scalar, withDb } from "../support/db"

const RUN = `${Date.now()}`
const INVITED_EMAIL = `e2e-invited-${RUN}@example.com`
const INVITATION_ID = `e2e-invitation-${RUN}`

test.use({ storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: "serial" })

test.beforeAll(async () => {
  await withDb(async (c) => {
    await c.query(
      `insert into invitation (id, "organizationId", email, role, status, "expiresAt", "inviterId", "createdAt")
       select $1, m."organizationId", $2, 'member', 'pending', now() + interval '2 days', m."userId", now()
       from member m join "user" u on u.id = m."userId" where u.email = 'demo-facility@tydei.com' limit 1`,
      [INVITATION_ID, INVITED_EMAIL],
    )
  })
})

test.afterAll(async () => {
  await withDb(async (c) => {
    await c.query(`delete from invitation where id = $1`, [INVITATION_ID])
    await c.query(`delete from "user" where email = $1`, [INVITED_EMAIL])
  })
})

async function fillSignUp(page: Page, email: string): Promise<void> {
  await page.getByLabel("Full Name").fill("Invited Person")
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery")
  await page.getByLabel("Confirm Password").fill("correct-horse-battery")
}

async function userCount(email: string): Promise<number> {
  return Number(await scalar(`select count(*)::int from "user" where email = $1`, [email]))
}

test("an invitation link offers sign-in and account creation without a session", async ({ page }) => {
  await page.goto(`/accept-invitation?id=${INVITATION_ID}`)
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `/login?callbackUrl=${encodeURIComponent(`/accept-invitation?id=${INVITATION_ID}`)}`,
  )
  await expect(page.getByRole("link", { name: "Create your account" })).toHaveAttribute(
    "href",
    `/sign-up?invitation=${INVITATION_ID}`,
  )
})

test("sign-up without the invitation link sends nothing and creates no account", async ({ page }) => {
  let posted = false
  page.on("request", (r) => {
    if (r.url().includes("/api/auth/sign-up/email")) posted = true
  })
  await page.goto("/sign-up")
  await fillSignUp(page, INVITED_EMAIL)
  await page.getByRole("button", { name: /create account|sign up/i }).click()
  await expect(page.getByText(/open the invitation link/i).first()).toBeVisible()
  expect(posted).toBe(false)
  expect(await userCount(INVITED_EMAIL)).toBe(0)
})

test("a direct sign-up request for an invited email without the invitation id creates no account", async ({
  request,
}) => {
  const res = await request.post("/api/auth/sign-up/email", {
    data: { name: "Attacker", email: INVITED_EMAIL, password: "attacker-password-1" },
  })
  expect(res.status()).toBe(200)
  expect(await userCount(INVITED_EMAIL)).toBe(0)
})

test("sign-up from the invitation link creates the account", async ({ page }) => {
  test.skip(
    Boolean(process.env.E2E_BASE_URL),
    "creating the account sends a real verification email from the remote app",
  )
  test.setTimeout(90_000)
  await page.goto(`/accept-invitation?id=${INVITATION_ID}`)
  await page.getByRole("link", { name: "Create your account" }).click()
  await expect(page).toHaveURL(new RegExp(`/sign-up\\?invitation=${INVITATION_ID}`))
  await fillSignUp(page, INVITED_EMAIL)
  await page.getByRole("button", { name: /create account|sign up/i }).click()
  await expect(page).toHaveURL(/\/sign-up-success/, { timeout: 30_000 })
  expect(await userCount(INVITED_EMAIL)).toBe(1)
})
