import { toNextJsHandler } from "better-auth/next-js"
import { auth } from "@/lib/auth-server"
import { MB, MalformedBodyError, malformedBodyResponse, readTextWithin } from "@/lib/api/bounded-body"
import { forwardSignUp, isSignUpEmailRequest } from "@/lib/auth/sign-up-gate"

const MAX_AUTH_BODY_BYTES = MB

const handlers = toNextJsHandler(auth)

export const GET = handlers.GET

export async function POST(request: Request) {
  let text: string
  try {
    const read = await readTextWithin(request, MAX_AUTH_BODY_BYTES)
    if (!read.ok) return read.response
    text = read.value
  } catch (err) {
    if (err instanceof MalformedBodyError) return malformedBodyResponse(err)
    throw err
  }
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  headers.delete("transfer-encoding")
  const forward = () =>
    handlers.POST(
      new Request(request.url, {
        method: request.method,
        headers,
        body: text.length > 0 ? text : undefined,
        signal: request.signal,
      }),
    )
  if (isSignUpEmailRequest(request.url)) return forwardSignUp(text, headers, forward)
  const response = await forward()
  return isSignOut(request.url) && response.ok ? withClearedCache(response) : response
}

const SIGN_OUT_CLEAR_SITE_DATA = '"cache"'

function isSignOut(url: string): boolean {
  return new URL(url).pathname.endsWith("/sign-out")
}

function withClearedCache(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set("Clear-Site-Data", SIGN_OUT_CLEAR_SITE_DATA)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
