import {
  generateText,
  NoObjectGeneratedError,
  Output,
  type LanguageModel,
  type ModelMessage,
} from "ai"
import type { z } from "zod"
import { toJSONSchema } from "zod/v4/core"
import { claudeModel, claudeSonnet } from "@/lib/ai/config"
import { isAbortLikeError } from "@/lib/ai/abort"

export interface GenerateStructuredInput<T> {
  schema: z.ZodSchema<T>
  instructions?: string
  messages: ModelMessage[]
  actionName: string
  primary?: LanguageModel
  fallback?: LanguageModel
  outputMode?: "native" | "plain"
  maxOutputTokens?: number
  abortSignal?: AbortSignal
}

export interface GenerateStructuredResult<T> {
  output: T
  text: string
  modelUsed: "primary" | "fallback"
}

function isTransientError(err: unknown): boolean {
  if (isAbortLikeError(err)) return false
  const msg = err instanceof Error ? err.message : String(err)
  return (
    /grammar compilation/i.test(msg) ||
    /overloaded/i.test(msg) ||
    /temporarily unavailable/i.test(msg) ||
    /rate.?limit/i.test(msg) ||
    /timeout/i.test(msg) ||
    /503|504|529/.test(msg)
  )
}

const ANTHROPIC_TOOL_MODE_OPTIONS = {
  anthropic: {
    structuredOutputMode: "jsonTool" as const,
  },
}

export function tryUnwrapEnvelope<T>(
  schema: z.ZodSchema<T>,
  err: unknown,
): T | null {
  const text = (err as { text?: unknown } | null)?.text
  if (typeof text !== "string" || !text) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null
  }
  const entries = Object.entries(parsed as Record<string, unknown>)
  if (entries.length !== 1) return null
  const [key, value] = entries[0]
  if (!/^(input|data|response|result|output|payload|parameters|arguments|args|json|object)$/i.test(key)) {
    return null
  }
  const res = schema.safeParse(value)
  if (res.success) return res.data
  return decodeStringifiedFields(schema, value)
}

export function tryDecodeStringifiedFields<T>(
  schema: z.ZodSchema<T>,
  err: unknown,
): T | null {
  const text = (err as { text?: unknown } | null)?.text
  if (typeof text !== "string" || !text) return null
  try {
    return decodeStringifiedFields(schema, JSON.parse(text))
  } catch {
    return null
  }
}

function decodeStringifiedFields<T>(schema: z.ZodSchema<T>, parsed: unknown): T | null {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null
  }
  let changed = false
  const decoded: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    decoded[key] = value
    if (typeof value !== "string" || !/^\s*[[{]/.test(value)) continue
    let inner: unknown
    try {
      inner = JSON.parse(value)
    } catch {
      continue
    }
    if (
      inner !== null &&
      typeof inner === "object" &&
      !Array.isArray(inner) &&
      Object.keys(inner).length === 1 &&
      key in inner
    ) {
      inner = (inner as Record<string, unknown>)[key]
    }
    decoded[key] = inner
    changed = true
  }
  if (!changed) return null
  const res = schema.safeParse(decoded)
  return res.success ? res.data : null
}

export function jsonOutputInstructions(schema: z.ZodTypeAny): string {
  const json = JSON.stringify(toJSONSchema(schema, { target: "draft-7", io: "input", reused: "inline" }))
  return `Respond with exactly one JSON object that conforms to this JSON Schema. Output the raw JSON only: no markdown fences, no prose before or after it, and no wrapper object around it.\n\n${json}`
}

function jsonCandidates(text: string): string[] {
  const trimmed = text.trim()
  const out = [trimmed]
  const fenced = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/)
  if (fenced?.[1]) out.push(fenced[1].trim())
  const first = trimmed.indexOf("{")
  const last = trimmed.lastIndexOf("}")
  if (first >= 0 && last > first) out.push(trimmed.slice(first, last + 1))
  return [...new Set(out)]
}

export function parseJsonOutput<T>(schema: z.ZodSchema<T>, text: string): T | null {
  for (const candidate of jsonCandidates(text)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(candidate)
    } catch {
      continue
    }
    const direct = schema.safeParse(parsed)
    if (direct.success) return direct.data
    const repaired = tryRepair(schema, { text: candidate })
    if (repaired !== null) return repaired
  }
  return null
}

function tryRepair<T>(schema: z.ZodSchema<T>, err: unknown): T | null {
  return tryUnwrapEnvelope(schema, err) ?? tryDecodeStringifiedFields(schema, err)
}

function isSchemaMismatch(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AI_NoObjectGeneratedError" ||
      /did not match schema/i.test(err.message))
  )
}

export async function generateStructured<T>(
  input: GenerateStructuredInput<T>,
): Promise<GenerateStructuredResult<T>> {
  const primary = input.primary ?? claudeModel
  const fallback = input.fallback ?? claudeSonnet

  const plain = input.outputMode === "plain"
  const callOpts = plain
    ? {
        instructions: [input.instructions, jsonOutputInstructions(input.schema)].filter(Boolean).join("\n\n"),
        messages: input.messages,
        abortSignal: input.abortSignal,
        maxOutputTokens: input.maxOutputTokens,
      }
    : {
        output: Output.object({ schema: input.schema }),
        instructions: input.instructions,
        messages: input.messages,
        providerOptions: ANTHROPIC_TOOL_MODE_OPTIONS,
        abortSignal: input.abortSignal,
        maxOutputTokens: input.maxOutputTokens,
      }

  const run = async (model: LanguageModel): Promise<{ output: T; text: string }> => {
    const result = await generateText({ model, ...callOpts })
    const text = result.text ?? ""
    if (!plain) return { output: (result as { output: T }).output, text }
    const output = parseJsonOutput(input.schema, text)
    if (output === null) {
      throw new NoObjectGeneratedError({
        message: "No object generated: response did not match schema.",
        text,
        response: result.response,
        usage: result.usage,
        finishReason: result.finishReason,
      })
    }
    return { output, text }
  }

  try {
    const result = await run(primary)
    return { ...result, modelUsed: "primary" }
  } catch (primaryErr: unknown) {
    const repaired = tryRepair(input.schema, primaryErr)
    if (repaired !== null) {
      console.warn(
        `[${input.actionName}] repaired malformed structured output from primary`,
      )
      return {
        output: repaired,
        text: String((primaryErr as { text?: unknown }).text ?? ""),
        modelUsed: "primary",
      }
    }
    if (!isTransientError(primaryErr) && !isSchemaMismatch(primaryErr)) {
      throw primaryErr
    }
    const msg =
      primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
    console.warn(
      `[${input.actionName}] primary model failed (${
        isSchemaMismatch(primaryErr) ? "schema mismatch" : "transient"
      }) — falling back:`,
      msg,
    )
    try {
      const result = await run(fallback)
      return { ...result, modelUsed: "fallback" }
    } catch (fallbackErr: unknown) {
      const repairedFallback = tryRepair(input.schema, fallbackErr)
      if (repairedFallback !== null) {
        console.warn(
          `[${input.actionName}] repaired malformed structured output from fallback`,
        )
        return {
          output: repairedFallback,
          text: String((fallbackErr as { text?: unknown }).text ?? ""),
          modelUsed: "fallback",
        }
      }
      throw fallbackErr
    }
  }
}

export function withCacheControl() {
  return {
    providerOptions: {
      anthropic: { cacheControl: { type: "ephemeral" as const } },
    },
  }
}
