import { NextResponse } from "next/server"

function hostOf(value: string | null): string | null {
  if (!value) return null
  try {
    return new URL(value).host
  } catch {
    return null
  }
}

export function denyCrossOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin")
  if (!origin) return null
  const originHost = hostOf(origin)
  const allowed = new Set(
    [
      request.headers.get("x-forwarded-host"),
      request.headers.get("host"),
      hostOf(request.url),
      hostOf(process.env.NEXT_PUBLIC_SITE_URL ?? null),
      hostOf(process.env.BETTER_AUTH_URL ?? null),
    ].filter((h): h is string => !!h),
  )
  if (originHost && allowed.has(originHost)) return null
  return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 })
}

export function denyUnlessJson(request: Request): NextResponse | null {
  const type = request.headers.get("content-type") ?? ""
  if (type.toLowerCase().startsWith("application/json")) return null
  return NextResponse.json({ error: "Expected application/json" }, { status: 415 })
}
