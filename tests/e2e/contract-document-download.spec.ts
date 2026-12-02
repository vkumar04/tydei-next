import { test, expect } from "../support/test"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

const TINY_PDF = Buffer.from(
  `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj
xref
0 4
0000000000 65535 f
0000000009 00000 n
0000000052 00000 n
0000000101 00000 n
trailer<</Size 4/Root 1 0 R>>
startxref
164
%%EOF`,
)

const DOC_NAME = `e2e-download-roundtrip-${Date.now()}.pdf`

test("uploaded document can be downloaded via a presigned URL", async ({
  page,
}) => {
  await page.goto("/dashboard/contracts")
  await expect(page.locator("table").first()).toBeVisible({ timeout: 15_000 })
  await page.locator("table tbody tr").first().locator("a").first().click()
  await expect(page.getByRole("tab", { name: /documents/i })).toBeVisible({
    timeout: 15_000,
  })
  await page.getByRole("tab", { name: /documents/i }).click()

  await page.getByRole("button", { name: /upload/i }).first().click()
  await expect(page.getByText("Upload Document")).toBeVisible()
  await page.locator('input[type="file"]').setInputFiles({
    name: DOC_NAME,
    mimeType: "application/pdf",
    buffer: TINY_PDF,
  })
  await expect(page.getByText(DOC_NAME).first()).toBeVisible({
    timeout: 15_000,
  })

  const downloadPromise = page.waitForEvent("download", { timeout: 15_000 })
  await page
    .getByRole("button", { name: /download/i })
    .last()
    .click()
  const download = await downloadPromise

  expect(download.url()).toMatch(/X-Amz-Signature=|X-Amz-Credential=/)
  expect(download.suggestedFilename()).toBe(DOC_NAME)

  const savedPath = await download.path()
  const { readFileSync } = await import("node:fs")
  expect(readFileSync(savedPath).subarray(0, 5).toString()).toBe("%PDF-")

  expect(page.url()).toMatch(/\/dashboard\/contracts\//)

  const docRow = page
    .locator("div.flex.items-center.justify-between", {
      hasText: DOC_NAME,
    })
    .first()
  await docRow.getByRole("button").last().click()
  await expect(page.getByText("Delete document?")).toBeVisible()
  await page.getByRole("button", { name: /^confirm$/i }).click()
  await expect(page.getByText(DOC_NAME)).toHaveCount(0, { timeout: 15_000 })
})
