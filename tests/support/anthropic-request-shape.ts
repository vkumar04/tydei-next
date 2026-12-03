import { createAnthropic } from "@ai-sdk/anthropic"
import { generateText, Output } from "ai"
import type { z } from "zod"

export const NATIVE_MAX_OPTIONAL_PARAMETERS = 24
export const NATIVE_MAX_UNION_PARAMETERS = 16
export const SDK_NATIVE_MAX_OPTIONAL_PROPERTIES = 10

export type StructuredOutputMode = "auto" | "jsonTool"

type Json = Record<string, unknown>

export interface AnthropicRequestShape {
  transport: "native" | "jsonTool"
  toolChoice: string | null
  schema: Json
  body: Json
}

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export async function captureAnthropicRequest(opts: {
  modelId: string
  schema: z.ZodType
  mode: StructuredOutputMode
}): Promise<AnthropicRequestShape> {
  let body: Json | null = null
  const provider = createAnthropic({
    apiKey: "test-key-never-sent",
    fetch: async (_input, init) => {
      body = JSON.parse(String(init?.body)) as Json
      return new Response(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "captured by test" },
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      )
    },
  })
  await generateText({
    model: provider(opts.modelId),
    output: Output.object({ schema: opts.schema }),
    prompt: "capture",
    maxRetries: 0,
    providerOptions:
      opts.mode === "jsonTool" ? { anthropic: { structuredOutputMode: "jsonTool" as const } } : undefined,
  }).catch(() => undefined)
  const sent = body as Json | null
  if (!sent) throw new Error(`The SDK sent no request for ${opts.modelId}`)

  const outputConfig = isRecord(sent.output_config) ? sent.output_config : null
  const format = outputConfig && isRecord(outputConfig.format) ? outputConfig.format : null
  if (format && isRecord(format.schema)) {
    return { transport: "native", toolChoice: null, schema: format.schema, body: sent }
  }
  const tools = Array.isArray(sent.tools) ? sent.tools.filter(isRecord) : []
  const jsonTool = tools.find((t) => t.name === "json")
  if (!jsonTool || !isRecord(jsonTool.input_schema)) {
    throw new Error(`The SDK sent neither output_config.format nor a json tool for ${opts.modelId}`)
  }
  const toolChoice = isRecord(sent.tool_choice) ? String(sent.tool_choice.type) : "auto"
  return { transport: "jsonTool", toolChoice, schema: jsonTool.input_schema, body: sent }
}

const UNSUPPORTED_NATIVE_KEYWORDS = [
  "oneOf",
  "not",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "maxItems",
  "uniqueItems",
  "patternProperties",
  "if",
  "then",
  "else",
] as const

const ANYOF_SIBLING_KEYWORDS = ["type", "properties", "items", "enum", "const"] as const

export interface NativeSchemaStats {
  optionalParameters: number
  unionParameters: number
  violations: string[]
}

export function nativeSchemaStats(root: Json): NativeSchemaStats {
  const stats: NativeSchemaStats = { optionalParameters: 0, unionParameters: 0, violations: [] }
  const resolving = new Set<string>()

  const resolve = (ref: string): unknown => {
    if (!ref.startsWith("#/")) return undefined
    let current: unknown = root
    for (const raw of ref.slice(2).split("/")) {
      const segment = raw.replace(/~1/g, "/").replace(/~0/g, "~")
      current = isRecord(current) ? current[segment] : undefined
    }
    return current
  }

  const visit = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((child, i) => visit(child, `${path}[${i}]`))
      return
    }
    if (!isRecord(node)) return

    if (typeof node.$ref === "string") {
      if (!node.$ref.startsWith("#")) {
        stats.violations.push(`${path}: external $ref ${node.$ref}`)
        return
      }
      if (resolving.has(node.$ref)) {
        stats.violations.push(`${path}: recursive $ref ${node.$ref}`)
        return
      }
      resolving.add(node.$ref)
      visit(resolve(node.$ref), `${path}→${node.$ref}`)
      resolving.delete(node.$ref)
      return
    }

    for (const keyword of UNSUPPORTED_NATIVE_KEYWORDS) {
      if (keyword in node) stats.violations.push(`${path}: unsupported keyword "${keyword}"`)
    }
    if (typeof node.minItems === "number" && node.minItems > 1) {
      stats.violations.push(`${path}: minItems ${node.minItems} (only 0 and 1 are supported)`)
    }
    if (Array.isArray(node.anyOf)) {
      stats.unionParameters += 1
      const siblings = ANYOF_SIBLING_KEYWORDS.filter((k) => k in node)
      if (siblings.length > 0) {
        stats.violations.push(`${path}: anyOf next to ${siblings.join(", ")}`)
      }
      visit(node.anyOf, `${path}.anyOf`)
    }
    if (Array.isArray(node.type)) stats.unionParameters += 1
    if (Array.isArray(node.allOf)) visit(node.allOf, `${path}.allOf`)

    const isObject = node.type === "object" || isRecord(node.properties)
    if (isObject) {
      if (node.additionalProperties !== false) {
        stats.violations.push(`${path}: object without additionalProperties: false`)
      }
      const properties = isRecord(node.properties) ? node.properties : {}
      const required = new Set(Array.isArray(node.required) ? node.required.map(String) : [])
      for (const [name, child] of Object.entries(properties)) {
        if (!required.has(name)) stats.optionalParameters += 1
        visit(child, `${path}.${name}`)
      }
    }
    if (node.items !== undefined) visit(node.items, `${path}[]`)
  }

  visit(root, "$")
  if (stats.optionalParameters > NATIVE_MAX_OPTIONAL_PARAMETERS) {
    stats.violations.push(
      `${stats.optionalParameters} optional parameters; output_config.format allows ${NATIVE_MAX_OPTIONAL_PARAMETERS}`,
    )
  }
  if (stats.unionParameters > NATIVE_MAX_UNION_PARAMETERS) {
    stats.violations.push(
      `${stats.unionParameters} union or nullable parameters; output_config.format allows ${NATIVE_MAX_UNION_PARAMETERS}`,
    )
  }
  return stats
}
