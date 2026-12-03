import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { claudeHaiku, claudeModel, claudeSonnet } from "@/lib/ai/config"
import { extractedAmendmentSchema } from "@/lib/ai/amendment-extract-schema"
import {
  facilityAnalysisInsightsSchema,
  vendorOpportunityInsightsSchema,
} from "@/lib/ai/analysis-insight-schemas"
import { chunkExtractSchema } from "@/lib/ai/contract-extract-merger"
import { richClassificationSchema } from "@/lib/ai/document-classification-schema"
import { buildGeneratedReportSchema } from "@/lib/ai/generated-report-schema"
import { extractedInvoiceSchema } from "@/lib/ai/invoice-extract-schema"
import { rebateInsightsResponseSchema } from "@/lib/ai/rebate-optimizer-schemas"
import { renewalBriefSchema } from "@/lib/ai/renewal-brief-schemas"
import { REPORT_COLUMN_TEMPLATES } from "@/lib/ai/report-classifier"
import {
  extractedContractSchema,
  extractedPayorContractSchema,
  supplyMatchSchema,
} from "@/lib/ai/schemas"
import { extractClausesResponseSchema } from "@/lib/contracts/clause-extractor"
import {
  NATIVE_MAX_OPTIONAL_PARAMETERS,
  NATIVE_MAX_UNION_PARAMETERS,
  SDK_NATIVE_MAX_OPTIONAL_PROPERTIES,
  captureAnthropicRequest,
  nativeSchemaStats,
  type StructuredOutputMode,
} from "@/tests/support/anthropic-request-shape"

const ROOT = path.resolve(__dirname, "../../..")

type SchemaEntry =
  | {
      schemas: ReadonlyArray<readonly [string, z.ZodType]>
      plainOnly?: boolean
      haikuOnly?: boolean
    }
  | { exempt: string }

const UNFORCED_JSON_TOOL_ALLOWLIST: Record<string, string> = {}

const CALL_SITE_SCHEMAS: Record<string, SchemaEntry> = {
  "app/api/ai/extract-contract/route.ts#extractedContractSchema": {
    schemas: [["extractedContractSchema", extractedContractSchema]],
    plainOnly: true,
  },
  "lib/ai/contract-extract-single.ts#extractedContractSchema": {
    schemas: [["extractedContractSchema", extractedContractSchema]],
    plainOnly: true,
  },
  "lib/ai/contract-extract-chunked.ts#chunkExtractSchema": {
    schemas: [["chunkExtractSchema", chunkExtractSchema]],
    haikuOnly: true,
  },
  "scripts/eval-chunk-jev.ts#chunkExtractSchema": {
    schemas: [["chunkExtractSchema", chunkExtractSchema]],
    haikuOnly: true,
  },
  "app/api/ai/extract-amendment/route.ts#extractedAmendmentSchema": {
    schemas: [["extractedAmendmentSchema", extractedAmendmentSchema]],
  },
  "app/api/ai/match-supplies/route.ts#supplyMatchSchema": {
    schemas: [["supplyMatchSchema", supplyMatchSchema]],
  },
  "app/api/ai/classify-document/route.ts#richClassificationSchema": {
    schemas: [["richClassificationSchema", richClassificationSchema]],
  },
  "app/api/ai/extract-invoice/route.ts#extractedInvoiceSchema": {
    schemas: [["extractedInvoiceSchema", extractedInvoiceSchema]],
    plainOnly: true,
  },
  "app/api/ai/extract-payor-contract/route.ts#extractedPayorContractSchema": {
    schemas: [["extractedPayorContractSchema", extractedPayorContractSchema]],
  },
  "lib/contracts/clause-extractor.ts#extractClausesResponseSchema": {
    schemas: [["extractClausesResponseSchema", extractClausesResponseSchema]],
  },
  "lib/actions/rebate-optimizer-insights.ts#rebateInsightsResponseSchema": {
    schemas: [["rebateInsightsResponseSchema", rebateInsightsResponseSchema]],
  },
  "lib/actions/contracts/renewal-brief.ts#renewalBriefSchema": {
    schemas: [["renewalBriefSchema", renewalBriefSchema]],
  },
  "lib/actions/ai/vendor-opportunity-insights.ts#vendorOpportunityInsightsSchema": {
    schemas: [["vendorOpportunityInsightsSchema", vendorOpportunityInsightsSchema]],
  },
  "lib/actions/ai/facility-analysis-insights.ts#facilityAnalysisInsightsSchema": {
    schemas: [["facilityAnalysisInsightsSchema", facilityAnalysisInsightsSchema]],
  },
  "lib/actions/ai/report-generator.ts#reportSchema": {
    schemas: Object.entries(REPORT_COLUMN_TEMPLATES).map(
      ([type, columns]) => [`reportSchema(${type})`, buildGeneratedReportSchema(columns)] as const,
    ),
  },
  "scripts/eval-column-mapping.ts#z.object(shape)": {
    exempt: "eval-only script; the shape is required strings, one per target field",
  },
}

const SCANNED_DIRS = ["app", "components", "hooks", "lib", "scripts"]
const SKIPPED_FILES = new Set(["lib/ai/generate-structured.ts"])
const CALL_START_RE = /\b(generateStructured|generateObject|streamObject|Output\.object)\(/g

function literalEnd(source: string, start: number): number {
  const quote = source[start]
  let i = start + 1
  while (i < source.length && source[i] !== quote) {
    if (source[i] === "\\") i += 2
    else if (quote === "`" && source[i] === "$" && source[i + 1] === "{") i = expressionEnd(source, i + 1) + 1
    else i += 1
  }
  return i
}

function expressionEnd(source: string, openBrace: number): number {
  let depth = 0
  for (let i = openBrace; i < source.length; i++) {
    const ch = source[i]
    if (ch === '"' || ch === "'" || ch === "`") {
      i = literalEnd(source, i)
      continue
    }
    if (ch === "{") depth += 1
    else if (ch === "}") {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return source.length
}

function callText(source: string, openParen: number): string {
  let depth = 0
  for (let i = openParen; i < source.length; i++) {
    const ch = source[i]
    if (ch === '"' || ch === "'" || ch === "`") {
      i = literalEnd(source, i)
      continue
    }
    if (ch === "(") depth += 1
    else if (ch === ")") {
      depth -= 1
      if (depth === 0) return source.slice(openParen, i + 1)
    }
  }
  return source.slice(openParen)
}

function structuredCalls(): Map<string, string[]> {
  const files = execFileSync("git", ["ls-files", "--", ...SCANNED_DIRS], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .filter((f) => !f.includes("__tests__") && !f.startsWith("lib/generated/") && !SKIPPED_FILES.has(f))
  const sites = new Map<string, string[]>()
  for (const file of files) {
    const source = readFileSync(path.join(ROOT, file), "utf8")
    for (const match of source.matchAll(CALL_START_RE)) {
      const text = callText(source, match.index + match[0].length - 1)
      const schema = text.match(/^\(\s*\{[\s\S]*?\bschema:\s*([^,\n}]+)/)?.[1]?.trim()
      if (!schema) continue
      const site = `${file}#${schema}`
      sites.set(site, [...(sites.get(site) ?? []), text])
    }
  }
  return sites
}

const MODELS = [
  ["opus", claudeModel.modelId],
  ["sonnet", claudeSonnet.modelId],
  ["haiku", claudeHaiku.modelId],
] as const
const MODES: readonly StructuredOutputMode[] = ["jsonTool", "auto"]

const AUDITED = Object.entries(CALL_SITE_SCHEMAS).flatMap(([site, entry]) =>
  "exempt" in entry ? [] : entry.schemas.map(([label, schema]) => ({ site, label, schema })),
)

describe("structured output call sites", () => {
  it("registers every schema passed to generateStructured / generateObject / Output.object", () => {
    const found = [...structuredCalls().keys()].toSorted()
    expect(found.length).toBeGreaterThan(10)
    expect(found.filter((site) => !(site in CALL_SITE_SCHEMAS))).toEqual([])
    expect(Object.keys(CALL_SITE_SCHEMAS).filter((site) => !found.includes(site))).toEqual([])
  })

  it("has outputMode: \"plain\" on every call of a plain-only site, checked call by call", () => {
    const calls = structuredCalls()
    const missing: string[] = []
    for (const [site, entry] of Object.entries(CALL_SITE_SCHEMAS)) {
      if ("exempt" in entry || !entry.plainOnly) continue
      for (const text of calls.get(site) ?? []) {
        if (!/\boutputMode:\s*"plain"/.test(text)) missing.push(site)
      }
    }
    expect(missing).toEqual([])
  })

  it("pins a Haiku-only call site to the Haiku handle in the call itself", () => {
    const calls = structuredCalls()
    const wrong: string[] = []
    for (const [site, entry] of Object.entries(CALL_SITE_SCHEMAS)) {
      if ("exempt" in entry || !entry.haikuOnly) continue
      for (const text of calls.get(site) ?? []) {
        if (!/\bmodel:\s*claudeHaiku\b/.test(text)) wrong.push(site)
      }
    }
    expect(wrong).toEqual([])
  })

  it("reads each call on its own, so a second call in the same file is not covered by the first", () => {
    const source = 'a(generateStructured({ schema: s, outputMode: "plain" })); b(generateStructured({ schema: s }))'
    const texts = [...source.matchAll(CALL_START_RE)].map((m) => callText(source, m.index + m[0].length - 1))
    expect(texts.map((t) => /outputMode:\s*"plain"/.test(t))).toEqual([true, false])
  })

  it("ignores parentheses inside string and template literals when finding the end of a call", () => {
    const source =
      'generateStructured({ schema: s, system: "close ) early", prompt: `a ${f(")")} b`, note: \'(\', outputMode: "plain" }); after()'
    const text = callText(source, source.indexOf("("))
    expect(text.endsWith('outputMode: "plain" })')).toBe(true)
    expect(text).not.toContain("after")
  })

  it("reads through a template nested inside a template expression", () => {
    const source = [
      "generateStructured({ schema: s, prompt: `a ${long ? `x ) ${f({ k: \"}\" })} )` : \"(\"} b ) \\` c`, ",
      'outputMode: "plain" }); after(generateStructured({ schema: t }))',
    ].join("")
    const texts = [...source.matchAll(CALL_START_RE)].map((m) => callText(source, m.index + m[0].length - 1))
    expect(texts).toHaveLength(2)
    expect(texts[0]!.endsWith('outputMode: "plain" })')).toBe(true)
    expect(texts[0]).not.toContain("after")
    expect(texts[1]).toBe("({ schema: t })")
    expect(texts.map((t) => /outputMode:\s*"plain"/.test(t))).toEqual([true, false])
  })

  it("stops at the end of the source when a literal is never closed", () => {
    const source = "generateStructured({ schema: s, prompt: `a ${b"
    expect(callText(source, source.indexOf("("))).toBe(source.slice(source.indexOf("(")))
  })
})

describe("unforced json tool on Opus and Sonnet", () => {
  it("is what the SDK sends for a schema over ten optionals, where the model may answer in prose", async () => {
    const sent = await captureAnthropicRequest({
      modelId: claudeSonnet.modelId,
      schema: extractedInvoiceSchema,
      mode: "jsonTool",
    })
    expect(`${sent.transport}/${sent.toolChoice}`).toBe("jsonTool/auto")
  })

  it("no schema reaches Opus or Sonnet as an unforced json tool unless it is plain-only or allowlisted", async () => {
    const unforced: string[] = []
    for (const [site, entry] of Object.entries(CALL_SITE_SCHEMAS)) {
      if ("exempt" in entry || entry.plainOnly || entry.haikuOnly) continue
      for (const [label, schema] of entry.schemas) {
        for (const modelId of [claudeModel.modelId, claudeSonnet.modelId]) {
          for (const mode of MODES) {
            const sent = await captureAnthropicRequest({ modelId, schema, mode })
            if (sent.transport === "jsonTool" && sent.toolChoice === "auto") {
              unforced.push(`${site} (${label}) on ${modelId} / ${mode}`)
            }
          }
        }
      }
    }
    const allowed = Object.keys(UNFORCED_JSON_TOOL_ALLOWLIST)
    expect(unforced.filter((u) => !allowed.some((site) => u.startsWith(site)))).toEqual([])
    expect(allowed.filter((site) => !unforced.some((u) => u.startsWith(site)))).toEqual([])
  })
})

describe("the installed SDK's transport choice", () => {
  const small = z.object({ a: z.string(), b: z.string().nullable() })
  const elevenOptionals = z.object(
    Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}`, z.string().optional()])),
  )

  it("sends a small schema natively on Opus and Sonnet even when jsonTool is requested", async () => {
    for (const modelId of [claudeModel.modelId, claudeSonnet.modelId]) {
      const sent = await captureAnthropicRequest({ modelId, schema: small, mode: "jsonTool" })
      expect(`${modelId} ${sent.transport}`).toBe(`${modelId} native`)
    }
  })

  it("honors jsonTool on Haiku with a forced tool choice", async () => {
    const sent = await captureAnthropicRequest({ modelId: claudeHaiku.modelId, schema: small, mode: "jsonTool" })
    expect(sent.transport).toBe("jsonTool")
    expect(sent.toolChoice).toBe("any")
  })

  it("falls back to a non-forced json tool above ten optional properties on Opus and Sonnet", async () => {
    expect(SDK_NATIVE_MAX_OPTIONAL_PROPERTIES).toBe(10)
    for (const modelId of [claudeModel.modelId, claudeSonnet.modelId]) {
      for (const mode of MODES) {
        const sent = await captureAnthropicRequest({ modelId, schema: elevenOptionals, mode })
        expect(sent.transport, `${modelId} ${mode}`).toBe("jsonTool")
        expect(sent.toolChoice, `${modelId} ${mode}`).toBe("auto")
      }
    }
  })

  it("never sends an open object natively", async () => {
    const open = z.object({ scores: z.record(z.string(), z.number()) })
    for (const [, modelId] of MODELS) {
      const sent = await captureAnthropicRequest({ modelId, schema: open, mode: "auto" })
      expect(`${modelId} ${sent.transport}`).toBe(`${modelId} jsonTool`)
    }
  })
})

describe("native structured-output limits", () => {
  it("flags more than 16 union parameters and more than 24 optional parameters", () => {
    const unions = Object.fromEntries(
      Array.from({ length: 17 }, (_, i) => [`n${i}`, { anyOf: [{ type: "string" }, { type: "null" }] }]),
    )
    const tooManyUnions = nativeSchemaStats({
      type: "object",
      properties: unions,
      required: Object.keys(unions),
      additionalProperties: false,
    })
    expect(tooManyUnions.unionParameters).toBe(17)
    expect(tooManyUnions.violations.join("\n")).toContain(
      `allows ${NATIVE_MAX_UNION_PARAMETERS}`,
    )

    const optionals = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`o${i}`, { type: "string" }]))
    const tooManyOptionals = nativeSchemaStats({
      type: "object",
      properties: optionals,
      additionalProperties: false,
    })
    expect(tooManyOptionals.violations.join("\n")).toContain(
      `allows ${NATIVE_MAX_OPTIONAL_PARAMETERS}`,
    )
  })

  it("counts type arrays as unions and rejects unsupported keywords and recursion", () => {
    const stats = nativeSchemaStats({
      type: "object",
      properties: {
        a: { type: ["string", "null"] },
        b: { type: "number", minimum: 0 },
        c: { $ref: "#/$defs/node" },
      },
      required: ["a", "b", "c"],
      additionalProperties: false,
      $defs: {
        node: {
          type: "object",
          properties: { child: { $ref: "#/$defs/node" } },
          required: ["child"],
          additionalProperties: false,
        },
      },
    })
    expect(stats.unionParameters).toBe(1)
    expect(stats.violations.join("\n")).toMatch(/unsupported keyword "minimum"/)
    expect(stats.violations.join("\n")).toMatch(/recursive \$ref/)
  })

  it("a schema over the union limit that the SDK would send natively is caught end to end", async () => {
    const seventeenNullables = z.object(
      Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`f${i}`, z.string().nullable()])),
    )
    const sent = await captureAnthropicRequest({
      modelId: claudeSonnet.modelId,
      schema: seventeenNullables,
      mode: "jsonTool",
    })
    expect(sent.transport).toBe("native")
    expect(nativeSchemaStats(sent.schema).violations).toHaveLength(1)
  })

  for (const { site, label, schema } of AUDITED) {
    it(`${label} (${site.split("#")[0]}) fits every transport the SDK picks for it`, async () => {
      const problems: string[] = []
      for (const [name, modelId] of MODELS) {
        for (const mode of MODES) {
          const sent = await captureAnthropicRequest({ modelId, schema, mode })
          if (sent.transport !== "native") continue
          for (const violation of nativeSchemaStats(sent.schema).violations) {
            problems.push(`${name} / ${mode}: ${violation}`)
          }
        }
      }
      expect(problems).toEqual([])
    })
  }
})
