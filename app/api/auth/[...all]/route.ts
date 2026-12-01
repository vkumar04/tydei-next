import { toNextJsHandler } from "better-auth/next-js"
import { auth } from "@/lib/auth-server"
import { MB, MalformedBodyError, malformedBodyResponse, readTextWithin } from "@/lib/api/bounded-body"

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
  return handlers.POST(
    new Request(request.url, {
      method: request.method,
      headers,
      body: text.length > 0 ? text : undefined,
      signal: request.signal,
    }),
  )
}
