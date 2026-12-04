import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { POST } from "@/app/api/ai/generate-report/route"

describe("AI Reports tab is off (g-fb-ai-report-table)", () => {
  it("the generator route answers 404 without calling the model", async () => {
    const res = await POST()
    expect(res.status).toBe(404)
    const src = readFileSync(join(process.cwd(), "app/api/ai/generate-report/route.ts"), "utf8")
    expect(src).not.toContain("generateReportFromPrompt")
  })

  it("the AI agent page has no Reports tab", () => {
    const client = readFileSync(
      join(process.cwd(), "components/facility/ai-agent/ai-agent-client.tsx"),
      "utf8",
    )
    expect(client).not.toContain('value="reports"')
    expect(client).not.toContain("ReportsTab")
    expect(existsSync(join(process.cwd(), "components/facility/ai-agent/reports-tab.tsx"))).toBe(false)
  })

  it("keeps the generator in place for the rebuild", () => {
    expect(existsSync(join(process.cwd(), "lib/actions/ai/report-generator.ts"))).toBe(true)
  })
})
