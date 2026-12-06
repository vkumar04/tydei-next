import { ZodError } from "zod"
import { unstable_rethrow } from "next/navigation"
import { isAccessDenied } from "@/lib/auth/access-denied"
import type { SafeResult } from "@/lib/actions/safe-result"

export type ActionResult<T> = SafeResult<T>
export type ActionSuccess<T> = Extract<SafeResult<T>, { ok: true }>
export type ActionFailure = Extract<SafeResult<never>, { ok: false }>

export class UserFacingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UserFacingError"
  }
}

export function actionOk<T>(data: T): ActionSuccess<T> {
  return { ok: true, data }
}

export function actionFail(error: string): ActionFailure {
  return { ok: false, error }
}

export function isActionFailure(value: unknown): value is ActionFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "ok" in value &&
    value.ok === false &&
    "error" in value &&
    typeof value.error === "string"
  )
}

type ZodIssue = ZodError["issues"][number]

function humanizeFieldName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function singular(name: string): string {
  const words = humanizeFieldName(name)
  return words.endsWith("ies")
    ? `${words.slice(0, -3)}y`
    : words.endsWith("s")
      ? words.slice(0, -1)
      : words
}

function zodIssueLocation(path: readonly PropertyKey[]): { field: string | null; within: string } {
  const parts: string[] = []
  let field: string | null = null
  for (let i = 0; i < path.length; i++) {
    const key = path[i]
    const next = path[i + 1]
    if (typeof key === "string" && typeof next === "number") {
      const label = singular(key)
      parts.push(`${parts.length > 0 ? label.toLowerCase() : label} ${next + 1}`)
      i++
    } else if (typeof key === "string") {
      field = key
    }
  }
  return { field: field ? humanizeFieldName(field) : null, within: parts.join(", ") }
}

function formatBound(value: unknown): string {
  if (typeof value === "bigint") return value.toString()
  return typeof value === "number" ? value.toLocaleString("en-US") : String(value)
}

const EXPECTED_TYPE_NOUNS: Record<string, string> = {
  string: "text",
  number: "a number",
  int: "a whole number",
  bigint: "a whole number",
  boolean: "true or false",
  date: "a valid date",
  array: "a list",
  tuple: "a list",
  set: "a list",
  object: "a group of fields",
  record: "a group of fields",
  map: "a group of fields",
  file: "a file",
  null: "empty",
  undefined: "empty",
}

function expectedTypeNoun(expected: string): string {
  const noun = EXPECTED_TYPE_NOUNS[expected]
  if (noun) return noun
  return /^[aeiou]/i.test(expected) ? `an ${expected}` : `a ${expected}`
}

const ZOD_DEFAULT_TYPE_MESSAGE = /expected \S+, received \S+$/

function isMissingValueIssue(issue: ZodIssue): boolean {
  if ("input" in issue) return issue.input === undefined || issue.input === null
  return /received (undefined|null)$/.test(issue.message)
}

function zodIssueRule(issue: ZodIssue): string | null {
  if (issue.code === "too_small") {
    const min = formatBound(issue.minimum)
    if (issue.origin === "string") return `must be at least ${min} characters`
    if (issue.origin === "array" || issue.origin === "set") return `needs at least ${min}`
    return issue.inclusive === false ? `must be more than ${min}` : `must be ${min} or more`
  }
  if (issue.code === "too_big") {
    const max = formatBound(issue.maximum)
    if (issue.origin === "string") return `must be at most ${max} characters`
    if (issue.origin === "array" || issue.origin === "set") return `allows at most ${max}`
    return issue.inclusive === false ? `must be less than ${max}` : `must be ${max} or less`
  }
  if (issue.code === "invalid_value" && issue.values.length > 0 && issue.values.length <= 12) {
    return `must be one of ${issue.values.map((v) => String(v)).join(", ")}`
  }
  if (issue.code === "invalid_type") {
    if (!("input" in issue) && !ZOD_DEFAULT_TYPE_MESSAGE.test(issue.message)) return null
    return isMissingValueIssue(issue)
      ? "is required"
      : `must be ${expectedTypeNoun(issue.expected)}`
  }
  return null
}

export function zodIssueMessage(err: ZodError): string {
  const first = err.issues[0]
  if (!first) return "The request was not valid."
  const { field, within } = zodIssueLocation(first.path)
  const rule = field ? zodIssueRule(first) : null
  const sentence = field
    ? rule
      ? `${field} ${rule}`
      : `${field}: ${first.message}`
    : first.message
  return within ? `${within}: ${sentence}` : sentence
}

export function userFacingMessage(err: unknown, fallback: string): string {
  if (err instanceof UserFacingError) return err.message
  if (err instanceof ZodError) return zodIssueMessage(err)
  if (isAccessDenied(err)) return err.message
  return fallback
}

export function failAction(
  tag: string,
  err: unknown,
  fallback: string,
  context: Record<string, unknown> = {},
): ActionFailure {
  unstable_rethrow(err)
  if (!(err instanceof UserFacingError) && !(err instanceof ZodError) && !isAccessDenied(err)) {
    console.error(tag, err, context)
  }
  return actionFail(userFacingMessage(err, fallback))
}

export function unwrapActionResult<T>(result: ActionResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

const OPAQUE_SERVER_ERROR_PATTERNS = [
  /Server Components render/i,
  /Minified React error/i,
  /omitted in production builds/i,
]

export function clientErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback
  const message = err.message.trim()
  if (!message) return fallback
  if (OPAQUE_SERVER_ERROR_PATTERNS.some((re) => re.test(message))) {
    return fallback
  }
  return message
}
