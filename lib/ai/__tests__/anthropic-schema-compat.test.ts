import { describe, it, expect } from "vitest"
import { z } from "zod"
import {
  renewalBriefSchema,
  renewalBriefInputSchema,
} from "@/lib/ai/renewal-brief-schemas"
import {
  rebateInsightsResponseSchema,
  rebateInsightsInputSchema,
} from "@/lib/ai/rebate-optimizer-schemas"

const FORBIDDEN_KEYWORDS: ReadonlyArray<readonly [string, RegExp]> = [
  ["minimum", /"minimum":/],
  ["maximum", /"maximum":/],
  ["exclusiveMinimum", /"exclusiveMinimum":/],
  ["exclusiveMaximum", /"exclusiveMaximum":/],
  ["pattern", /"pattern":/],
  ["multipleOf", /"multipleOf":/],
]

function walkNode(node: unknown, visit: (node: Record<string, unknown>) => void) {
  if (!node || typeof node !== "object") return
  if (Array.isArray(node)) {
    for (const item of node) walkNode(item, visit)
    return
  }
  const obj = node as Record<string, unknown>
  visit(obj)
  for (const value of Object.values(obj)) walkNode(value, visit)
}

function findIntegerWithFormat(json: unknown): string[] {
  const hits: string[] = []
  walkNode(json, (obj) => {
    if (obj.type === "integer" && typeof obj.format === "string") {
      hits.push(String(obj.format))
    }
  })
  return hits
}

function findEmptyPropertySchemas(json: unknown): string[] {
  const hits: string[] = []
  walkNode(json, (obj) => {
    const props = obj.properties
    if (!props || typeof props !== "object") return
    for (const [key, value] of Object.entries(props as Record<string, unknown>)) {
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value as Record<string, unknown>).length === 0
      ) {
        hits.push(key)
      }
    }
  })
  return hits
}

function assertAnthropicCompatible(schema: z.ZodType, label: string) {
  const json = z.toJSONSchema(schema)
  const serialized = JSON.stringify(json)
  for (const [name, re] of FORBIDDEN_KEYWORDS) {
    expect(
      serialized,
      `${label}: JSON schema contains forbidden keyword "${name}" which Anthropic's Messages API rejects`,
    ).not.toMatch(re)
  }
  const integerFormats = findIntegerWithFormat(json)
  expect(
    integerFormats,
    `${label}: JSON schema has integer type(s) with format=${JSON.stringify(
      integerFormats,
    )}; Anthropic rejects "format" on integer leaves`,
  ).toEqual([])

  const emptyProps = findEmptyPropertySchemas(json)
  expect(
    emptyProps,
    `${label}: JSON schema has empty-object property schema(s) ${JSON.stringify(
      emptyProps,
    )} — likely z.any(); switch to z.unknown() or an explicit shape`,
  ).toEqual([])
}

function assertHasTopLevelDescription(schema: z.ZodType, label: string) {
  const json = z.toJSONSchema(schema) as { description?: unknown }
  expect(
    typeof json.description === "string" && json.description.trim().length > 0,
    `${label}: top-level schema is missing a .describe(...) — add one so the JSON Schema document has a description field`,
  ).toBe(true)
}

const TOP_LEVEL_SCHEMAS: ReadonlyArray<readonly [string, z.ZodType]> = [
  ["renewalBriefSchema", renewalBriefSchema],
  ["renewalBriefInputSchema", renewalBriefInputSchema],
  ["rebateInsightsResponseSchema", rebateInsightsResponseSchema],
  ["rebateInsightsInputSchema", rebateInsightsInputSchema],
]

describe("AI schemas — Anthropic Messages API compatibility", () => {
  for (const [label, schema] of TOP_LEVEL_SCHEMAS) {
    it(`${label}: no forbidden JSON Schema keywords`, () => {
      assertAnthropicCompatible(schema, label)
    })
  }
})

describe("AI schemas — drift guards", () => {
  for (const [label, schema] of TOP_LEVEL_SCHEMAS) {
    it(`${label}: has a top-level description`, () => {
      assertHasTopLevelDescription(schema, label)
    })
  }
})
