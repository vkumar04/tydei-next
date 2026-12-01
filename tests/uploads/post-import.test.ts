import { afterEach, describe, expect, it, vi } from "vitest"
import { postImportForm, postImportJson } from "@/lib/api/post-import"

const fetchMock = vi.fn<typeof fetch>()

afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

function stub(response: Response) {
  fetchMock.mockResolvedValue(response)
  vi.stubGlobal("fetch", fetchMock)
}

describe("postImportJson", () => {
  it("POSTs the payload as JSON and returns the parsed body", async () => {
    stub(Response.json({ imported: 3 }))
    const res = await postImportJson<{ imported: number }>("/api/import-cog", { records: [1, 2, 3] })
    expect(res).toEqual({ imported: 3 })
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe("/api/import-cog")
    expect(init?.method).toBe("POST")
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json")
    expect(init?.body).toBe(JSON.stringify({ records: [1, 2, 3] }))
  })

  it("throws the route's error message", async () => {
    stub(Response.json({ error: "Your access is read-only" }, { status: 403 }))
    await expect(postImportJson("/api/import-cog", {})).rejects.toThrow("Your access is read-only")
  })

  it("explains a 413 that came back without a JSON body", async () => {
    stub(new Response("<html>Payload Too Large</html>", { status: 413 }))
    await expect(postImportJson("/api/import-cog", {})).rejects.toThrow(/too large/)
  })

  it("names the route and status for other non-JSON failures", async () => {
    stub(new Response("bad gateway", { status: 502 }))
    await expect(postImportJson("/api/import-vendor-cog", {})).rejects.toThrow("/api/import-vendor-cog failed (502)")
  })
})

describe("postImportForm", () => {
  it("sends the FormData untouched so the browser sets the multipart boundary", async () => {
    stub(Response.json({ created: 1, failed: 0, errors: [] }))
    const form = new FormData()
    form.append("kind", "case_data")
    await postImportForm("/api/import-case-costing", form)
    const [, init] = fetchMock.mock.calls[0] ?? []
    expect(init?.body).toBe(form)
    expect(init?.headers).toBeUndefined()
  })
})
