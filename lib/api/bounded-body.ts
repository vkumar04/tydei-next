import { NextResponse } from "next/server"

export const MB = 1024 * 1024

export const MULTIPART_OVERHEAD_BYTES = MB

export type BoundedBody<T> =
  | { ok: true; value: T }
  | { ok: false; response: NextResponse }

export class BodyTooLargeError extends Error {
  readonly limitBytes: number

  constructor(limitBytes: number) {
    super(
      `Upload is larger than the ${formatLimit(limitBytes)} limit for this import. Split the file into smaller files and upload them separately.`,
    )
    this.name = "BodyTooLargeError"
    this.limitBytes = limitBytes
  }
}

export function formatLimit(bytes: number): string {
  return bytes >= MB ? `${Math.round(bytes / MB)}MB` : `${Math.round(bytes / 1024)}KB`
}

export function declaredLengthExceeds(request: Request, limitBytes: number): boolean {
  const raw = request.headers.get("content-length")
  if (!raw) return false
  const declared = Number(raw)
  return Number.isFinite(declared) && declared > limitBytes
}

export function limitStream(
  body: ReadableStream<Uint8Array>,
  limitBytes: number,
  onExceeded: () => void,
): ReadableStream<Uint8Array> {
  let total = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength
        if (total > limitBytes) {
          onExceeded()
          controller.error(new BodyTooLargeError(limitBytes))
          return
        }
        controller.enqueue(chunk)
      },
    }),
  )
}

function tooLarge(limitBytes: number): { ok: false; response: NextResponse } {
  const err = new BodyTooLargeError(limitBytes)
  return {
    ok: false,
    response: NextResponse.json(
      { error: err.message, limitBytes },
      { status: 413 },
    ),
  }
}

export class MalformedBodyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "MalformedBodyError"
  }
}

export function malformedBodyResponse(err: MalformedBodyError): NextResponse {
  return NextResponse.json({ error: err.message }, { status: 400 })
}

async function readWithin<T>(
  request: Request,
  limitBytes: number,
  parse: (source: Body) => Promise<T>,
  invalidMessage: string,
): Promise<BoundedBody<T>> {
  if (declaredLengthExceeds(request, limitBytes)) return tooLarge(limitBytes)
  let exceeded = false
  const source: Body = request.body
    ? new Response(
        limitStream(request.body, limitBytes, () => {
          exceeded = true
        }),
        { headers: { "content-type": request.headers.get("content-type") ?? "" } },
      )
    : request
  try {
    return { ok: true, value: await parse(source) }
  } catch (err) {
    if (exceeded || err instanceof BodyTooLargeError) return tooLarge(limitBytes)
    throw new MalformedBodyError(invalidMessage, { cause: err })
  }
}

export function readFormDataWithin(
  request: Request,
  limitBytes: number,
): Promise<BoundedBody<FormData>> {
  return readWithin(
    request,
    limitBytes,
    (source) => source.formData(),
    "Expected a multipart/form-data upload",
  )
}

export function readTextWithin(
  request: Request,
  limitBytes: number,
): Promise<BoundedBody<string>> {
  return readWithin(
    request,
    limitBytes,
    (source) => source.text(),
    "Request body could not be read",
  )
}

export function readJsonWithin(
  request: Request,
  limitBytes: number,
): Promise<BoundedBody<unknown>> {
  return readWithin<unknown>(
    request,
    limitBytes,
    (source) => source.json(),
    "Request body is not valid JSON",
  )
}
