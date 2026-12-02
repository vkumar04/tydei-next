import { headers } from "next/headers"
import { connection } from "next/server"

const PROXY_HEADERS = [
  "x-forwarded-for",
  "x-real-ip",
  "x-envoy-external-address",
  "cf-connecting-ip",
  "true-client-ip",
  "x-client-ip",
  "forwarded",
  "x-forwarded-host",
  "x-forwarded-proto",
]

export async function GET() {
  await connection()
  if (process.env.LOG_PROXY_HEADERS === "1") {
    const h = await headers()
    const seen: Record<string, string> = {}
    for (const name of PROXY_HEADERS) {
      const v = h.get(name)
      if (v !== null) seen[name] = v
    }
    console.info("[proxy-headers]", JSON.stringify(seen))
  }
  return new Response("ok", {
    status: 200,
    headers: { "content-type": "text/plain", "cache-control": "no-store" },
  })
}
