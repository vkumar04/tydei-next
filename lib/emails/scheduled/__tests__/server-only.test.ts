import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = join(import.meta.dirname, "..", "..", "..", "..")
const SCHEDULED = join(ROOT, "lib/emails/scheduled")

const files = [
  ...readdirSync(SCHEDULED)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join("lib/emails/scheduled", f)),
  "lib/dashboard/kpi-summary.ts",
]

describe("scheduled email and dashboard loaders stay on the server", () => {
  it.each(files)("%s imports server-only first", (file) => {
    const src = readFileSync(join(ROOT, file), "utf8")
    expect(src.split("\n")[0]).toBe('import "server-only"')
  })

  it("covers every module in lib/emails/scheduled", () => {
    expect(files.length).toBeGreaterThanOrEqual(9)
  })
})
