import { test as setup } from "@playwright/test"
import { browserSignIn } from "../support/sign-in"

setup("authenticate as facility user", async ({ page, context }) => {
  await browserSignIn(
    page,
    "demo-facility@tydei.com",
    "demo-facility-2024",
    /\/dashboard/,
  )
  await context.storageState({ path: "tests/visual/.auth/state.json" })
  await context.storageState({ path: "tests/visual/.auth/facility.json" })
})

setup("authenticate as vendor user", async ({ page, context }) => {
  await browserSignIn(
    page,
    "demo-vendor@tydei.com",
    "demo-vendor-2024",
    /\/vendor/,
  )
  await context.storageState({ path: "tests/visual/.auth/vendor.json" })
})

setup("authenticate as admin user", async ({ page, context }) => {
  await browserSignIn(
    page,
    "demo-admin@tydei.com",
    "demo-admin-2024",
    /\/admin/,
  )
  await context.storageState({ path: "tests/visual/.auth/admin.json" })
})
