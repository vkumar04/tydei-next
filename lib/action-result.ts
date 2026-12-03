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

export function zodIssueMessage(err: ZodError): string {
  const first = err.issues[0]
  if (!first) return "The request was not valid."
  const path = first.path.map(String).join(".")
  return path ? `${path}: ${first.message}` : first.message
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
