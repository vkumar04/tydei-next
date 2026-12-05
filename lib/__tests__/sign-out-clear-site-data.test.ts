import { describe, expect, it, vi } from "vitest"

const upstreamPost = vi.hoisted(() =>
  vi.fn(async (req: Request) => {
    const headers = new Headers({ "content-type": "application/json" })
    headers.append("set-cookie", "better-auth.session_token=; Max-Age=0; Path=/")
    headers.append("set-cookie", "better-auth.session_data=; Max-Age=0; Path=/")
    const status = new URL(req.url).searchParams.get("status") === "401" ? 401 : 200
    return new Response(JSON.stringify({ success: status === 200 }), { status, headers })
  }),
)

vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: () => ({ GET: vi.fn(), POST: upstreamPost }),
}))
vi.mock("@/lib/auth-server", () => ({ auth: {} }))

import { POST } from "@/app/api/auth/[...all]/route"

function post(path: string) {
  return POST(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  )
}

describe("sign-out response", () => {
  it("clears the HTTP cache, never storage, and keeps the cookie-clearing headers", async () => {
    const res = await post("/sign-out")
    expect(res.status).toBe(200)
    expect(res.headers.get("Clear-Site-Data")).toBe('"cache"')
    expect(res.headers.get("Clear-Site-Data")).not.toMatch(/storage|cookies/)
    expect(res.headers.getSetCookie()).toHaveLength(2)
  })

  it("leaves other auth endpoints and a failed sign-out alone", async () => {
    expect((await post("/sign-in/email")).headers.get("Clear-Site-Data")).toBeNull()
    expect((await post("/sign-out?status=401")).headers.get("Clear-Site-Data")).toBeNull()
  })
})
