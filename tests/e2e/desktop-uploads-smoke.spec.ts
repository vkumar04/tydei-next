import { test, expect } from "../support/test"
import fs from "node:fs"

const MAKO_PDF = process.env.UPLOAD_MAKO_PDF ?? ""
const SYK_CARVE = process.env.UPLOAD_SYK_CARVE ?? ""
const SYK_COG = process.env.UPLOAD_SYK_COG ?? ""

test.describe("Mako PDF — vendor contract upload", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })
  test.skip(
    !MAKO_PDF || !fs.existsSync(MAKO_PDF),
    "Set UPLOAD_MAKO_PDF to a real PDF to enable this test",
  )

  test("uploads MAKO PDF to vendor Submit New Contract", async ({
    page,
  }) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        // eslint-disable-next-line no-console
        console.log("BROWSER ERR:", msg.text())
      }
    })

    await page.goto("/vendor/contracts/new")
    await expect(
      page.getByRole("tab", { name: /upload pdf/i }),
    ).toBeVisible({ timeout: 15_000 })
    await page.getByRole("tab", { name: /upload pdf/i }).click()

    const fileInput = page.locator('input[type="file"]').first()
    await expect(fileInput).toBeAttached({ timeout: 10_000 })
    await fileInput.setInputFiles(MAKO_PDF)

    await expect(
      page.getByText(/AI Contract Extraction|extracting|analyzing|empty response/i)
        .first(),
    ).toBeVisible({ timeout: 30_000 })

    await page.waitForTimeout(15_000)
    const dialogText = await page.locator('[role="dialog"]').first().innerText().catch(() => "")
    // eslint-disable-next-line no-console
    console.log("MAKO dialog state:", dialogText.slice(0, 400))
  })
})

test.describe("SYK Carve out — COG bulk import dialog", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })
  test.setTimeout(120_000)
  test.skip(
    !SYK_CARVE || !fs.existsSync(SYK_CARVE),
    "Set UPLOAD_SYK_CARVE to a real .xlsx to enable this test",
  )

  test("uploads SYK Carve out xlsx via /dashboard/cog-data Import", async ({
    page,
  }) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        // eslint-disable-next-line no-console
        console.log("BROWSER ERR:", msg.text())
      }
    })

    await page.goto("/dashboard/cog-data")
    await page.getByRole("button", { name: /^import$/i }).click({
      timeout: 10_000,
    })

    await expect(
      page.getByRole("heading", { name: /import cog data/i }),
    ).toBeVisible({ timeout: 10_000 })

    const fileInput = page.locator('input[type="file"]').first()
    await fileInput.setInputFiles(SYK_CARVE)

    await page.waitForTimeout(30_000)
    const dialogText = await page
      .locator('[role="dialog"]')
      .first()
      .innerText()
      .catch(() => "")
    // eslint-disable-next-line no-console
    console.log("SYK CARVE dialog state:", dialogText.slice(0, 600))
  })
})

test.describe("SYK joint pricing COG — large XLSX bulk import", () => {
  test.use({ storageState: "tests/e2e/.auth/facility.json" })
  test.setTimeout(180_000)
  test.skip(
    !SYK_COG || !fs.existsSync(SYK_COG),
    "Set UPLOAD_SYK_COG to a real .xlsx to enable this test",
  )

  test("uploads syk joint pricing COG xlsx (multi-MB) via Import", async ({
    page,
  }) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        // eslint-disable-next-line no-console
        console.log("BROWSER ERR:", msg.text())
      }
    })

    await page.goto("/dashboard/cog-data")
    await page.getByRole("button", { name: /^import$/i }).click({
      timeout: 10_000,
    })

    await expect(
      page.getByRole("heading", { name: /import cog data/i }),
    ).toBeVisible({ timeout: 10_000 })

    const fileInput = page.locator('input[type="file"]').first()
    await fileInput.setInputFiles(SYK_COG)

    await page.waitForTimeout(60_000)
    const dialogText = await page
      .locator('[role="dialog"]')
      .first()
      .innerText()
      .catch(() => "")
    // eslint-disable-next-line no-console
    console.log("SYK COG dialog state:", dialogText.slice(0, 800))
  })
})
