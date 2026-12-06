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

  it("names a wrong type with the right article", () => {
    const typed = z.object({
      count: z.int(),
      items: z.array(z.string()),
      amount: z.number(),
      name: z.string(),
      active: z.boolean(),
      start: z.date(),
      details: z.object({ a: z.string() }),
    })
    const valid = {
      count: 1,
      items: [],
      amount: 1,
      name: "a",
      active: true,
      start: new Date(),
      details: { a: "a" },
    }
    const cases: Array<[string, unknown, string]> = [
      ["count", "x", "Count must be a number"],
      ["count", 1.5, "Count must be a whole number"],
      ["items", "x", "Items must be a list"],
      ["amount", "x", "Amount must be a number"],
      ["name", 1, "Name must be text"],
      ["active", "x", "Active must be true or false"],
      ["start", "x", "Start must be a valid date"],
      ["details", "x", "Details must be a group of fields"],
    ]
    for (const [key, bad, expected] of cases) {
      const r = typed.safeParse({ ...valid, [key]: bad })
      if (r.success) throw new Error("expected a validation failure")
      const message = zodIssueMessage(r.error)
      expect(message).toBe(expected)
      expect(message).not.toMatch(/\ba (array|int|object|e|i|o|u)/)
    }
  })

  it("says a missing value is required", () => {
    const r = z.object({ amount: z.number() }).safeParse({})
    if (r.success) throw new Error("expected a validation failure")
    expect(zodIssueMessage(r.error)).toBe("Amount is required")
  })

  it("falls back to the type name with an article", () => {
    const r = z.object({ id: z.symbol() }).safeParse({ id: "x" })
    if (r.success) throw new Error("expected a validation failure")
    expect(zodIssueMessage(r.error)).toBe("Id must be a symbol")
  })

  it("says required for a null value", () => {
    const r = z.object({ amount: z.number() }).safeParse({ amount: null })
    if (r.success) throw new Error("expected a validation failure")
    expect(zodIssueMessage(r.error)).toBe("Amount is required")
  })

  it("passes a custom wrong-type message through instead of a generic rule", () => {
    const r = z
      .object({ amount: z.number({ error: "Saisissez un montant" }) })
      .safeParse({ amount: "x" })
    if (r.success) throw new Error("expected a validation failure")
    expect(zodIssueMessage(r.error)).toBe("Amount: Saisissez un montant")
  })

  it("is what the vendor submission route returns", () => {
    const src = readFileSync(
      join(process.cwd(), "app/api/import-pending-contract/route.ts"),
      "utf8",
    )
    expect(src).toContain("zodIssueMessage(parsed.error)")
  })
})
