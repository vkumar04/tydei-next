import { describe, it, expect } from "vitest"
import { z } from "zod"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { zodIssueMessage } from "@/lib/action-result"

const schema = z.object({
  submission: z.object({
    totalValue: z.number().min(0),
    contractName: z.string().min(1),
    terms: z.array(
      z.object({ tiers: z.array(z.object({ rebateValue: z.number().positive() })) }),
    ),
  }),
})

function messageFor(value: unknown): string {
  const r = schema.safeParse(value)
  if (r.success) throw new Error("expected a validation failure")
  return zodIssueMessage(r.error)
}

describe("zodIssueMessage", () => {
  it("names the field in words and states the rule", () => {
    expect(
      messageFor({ submission: { totalValue: -1, contractName: "a", terms: [] } }),
    ).toBe("Total value must be 0 or more")
  })

  it("says which list item failed", () => {
    expect(
      messageFor({
        submission: {
          totalValue: 1,
          contractName: "a",
          terms: [{ tiers: [{ rebateValue: 1 }, { rebateValue: 0 }] }],
        },
      }),
    ).toBe("Term 1, tier 2: Rebate value must be more than 0")
  })

  it("never leaks the raw zod path or wording", () => {
    for (const value of [
      { submission: { totalValue: -1, contractName: "a", terms: [] } },
      { submission: { totalValue: 1, contractName: "", terms: [] } },
      { submission: { totalValue: "x", contractName: "a", terms: [] } },
    ]) {
      const message = messageFor(value)
      expect(message).not.toContain("submission.")
      expect(message).not.toContain("Too small")
      expect(message).not.toMatch(/>=|<=/)
    }
  })

  it("is what the vendor submission route returns", () => {
    const src = readFileSync(
      join(process.cwd(), "app/api/import-pending-contract/route.ts"),
      "utf8",
    )
    expect(src).toContain("zodIssueMessage(parsed.error)")
  })
})
