import { type NextRequest, NextResponse } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import {
  isDocumentNavigation,
  matchVendorContractRoute,
  vendorContractRouteMissing,
  type VendorContractRoute,
} from "@/lib/vendor/contract-route-visibility"

const securityHeaders = {
  "X-DNS-Prefetch-Control": "on",
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  const isApi = path.startsWith("/api/")

  const sessionToken = getSessionCookie(request)

  if (!sessionToken) {
    if (isApi) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const url = new URL("/login", request.url)
    url.searchParams.set("callbackUrl", request.nextUrl.pathname)
    return NextResponse.redirect(url)
  }

  const vendorContractRoute =
    !isApi && isDocumentNavigation(request.method, request.headers)
      ? matchVendorContractRoute(path)
      : null
  if (
    vendorContractRoute &&
    (vendorContractRoute.kind === "malformed" ||
      (await routeIsMissing(request, vendorContractRoute)))
  ) {
    return NextResponse.rewrite(new URL("/vendor/contract-not-found", request.url), {
      status: 404,
    })
  }

  const response = NextResponse.next()

  for (const [key, value] of Object.entries(securityHeaders)) {
    response.headers.set(key, value)
  }

  return response
}

async function routeIsMissing(
  request: NextRequest,
  route: VendorContractRoute,
): Promise<boolean> {
  try {
    return await vendorContractRouteMissing(request.headers, route)
  } catch (err) {
    console.error("[proxy:vendor-contract-route]", err)
    return false
  }
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/vendor/:path*",
    "/admin/:path*",
    "/api/((?!auth/|webhooks/|health|cron/|import-|parse-file|ai/extract-|ai/classify-document|ai/document-text).*)",
  ],
}
