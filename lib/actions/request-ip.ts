import { headers } from "next/headers"

export async function clientIp(): Promise<string> {
  const hdrs = await headers()
  const forwarded = hdrs.get("x-forwarded-for")
  return (
    forwarded?.split(",")[0]?.trim() ||
    hdrs.get("x-real-ip") ||
    "unknown"
  )
}
