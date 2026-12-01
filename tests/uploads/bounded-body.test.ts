import { describe, expect, it } from "vitest"
import {
  BodyTooLargeError,
  MalformedBodyError,
  declaredLengthExceeds,
  formatLimit,
  readFormDataWithin,
  readJsonWithin,
} from "@/lib/api/bounded-body"

const URL = "http://localhost/api/import-test"

function streamOf(chunkBytes: number, chunks: number, onPull?: () => void): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(chunkBytes).fill(0x20)
  let sent = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.()
      if (sent >= chunks) {
        controller.close()
        return
      }
      sent += 1
      controller.enqueue(chunk)
    },
  })
}

function streamedRequest(body: ReadableStream<Uint8Array>, contentType: string): Request {
  return new Request(URL, {
    method: "POST",
    headers: { "content-type": contentType },
    body,
    duplex: "half",
  } as RequestInit)
}

describe("declaredLengthExceeds", () => {
  it("compares the declared content-length against the limit", () => {
    const req = (len: string) => new Request(URL, { method: "POST", headers: { "content-length": len }, body: "x" })
    expect(declaredLengthExceeds(req("11"), 10)).toBe(true)
    expect(declaredLengthExceeds(req("10"), 10)).toBe(false)
    expect(declaredLengthExceeds(req("garbage"), 10)).toBe(false)
    expect(declaredLengthExceeds(new Request(URL), 10)).toBe(false)
  })
})

describe("formatLimit", () => {
  it("renders MB and KB limits", () => {
    expect(formatLimit(100 * 1024 * 1024)).toBe("100MB")
    expect(formatLimit(512 * 1024)).toBe("512KB")
  })
})

describe("readJsonWithin", () => {
  it("parses a JSON body under the limit", async () => {
    const req = new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ records: [1, 2, 3] }),
    })
    const res = await readJsonWithin(req, 1024)
    expect(res).toEqual({ ok: true, value: { records: [1, 2, 3] } })
  })

  it("rejects from the declared content-length with 413 without reading the body", async () => {
    let pulls = 0
    const req = new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(2048) },
      body: streamOf(64, 4, () => {
        pulls += 1
      }),
      duplex: "half",
    } as RequestInit)
    const res = await readJsonWithin(req, 1024)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.response.status).toBe(413)
    const body = (await res.response.json()) as { error: string; limitBytes: number }
    expect(body.limitBytes).toBe(1024)
    expect(body.error).toMatch(/1KB limit/)
    expect(pulls).toBeLessThanOrEqual(1)
  })

  it("stops reading a chunked body with no content-length once it passes the limit", async () => {
    let pulls = 0
    const req = streamedRequest(
      streamOf(256, 10_000, () => {
        pulls += 1
      }),
      "application/json",
    )
    const res = await readJsonWithin(req, 1024)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.response.status).toBe(413)
    expect(pulls).toBeLessThan(20)
  })

  it("throws MalformedBodyError for invalid JSON", async () => {
    const req = new Request(URL, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" })
    await expect(readJsonWithin(req, 1024)).rejects.toBeInstanceOf(MalformedBodyError)
  })
})

describe("readFormDataWithin", () => {
  it("parses multipart uploads under the limit", async () => {
    const form = new FormData()
    form.append("kind", "case_data")
    form.append("file", new File(["a,b\n1,2\n"], "cases.csv", { type: "text/csv" }))
    const res = await readFormDataWithin(new Request(URL, { method: "POST", body: form }), 64 * 1024)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.value.get("kind")).toBe("case_data")
    const file = res.value.get("file")
    expect(file).toBeInstanceOf(File)
    expect(await (file as File).text()).toBe("a,b\n1,2\n")
  })

  it("rejects a multipart upload larger than the limit with 413", async () => {
    const form = new FormData()
    form.append("file", new File([new Uint8Array(8 * 1024)], "big.csv", { type: "text/csv" }))
    const res = await readFormDataWithin(new Request(URL, { method: "POST", body: form }), 4 * 1024)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.response.status).toBe(413)
  })

  it("throws MalformedBodyError when the body is not multipart", async () => {
    const req = new Request(URL, { method: "POST", headers: { "content-type": "text/plain" }, body: "hello" })
    await expect(readFormDataWithin(req, 1024)).rejects.toBeInstanceOf(MalformedBodyError)
  })
})

describe("BodyTooLargeError", () => {
  it("names the limit and tells the user to split the file", () => {
    const err = new BodyTooLargeError(100 * 1024 * 1024)
    expect(err.message).toBe(
      "Upload is larger than the 100MB limit for this import. Split the file into smaller files and upload them separately.",
    )
    expect(err.limitBytes).toBe(100 * 1024 * 1024)
  })
})
