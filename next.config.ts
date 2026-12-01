import type { NextConfig } from "next"
import bundleAnalyzer from "@next/bundle-analyzer"

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: [
    "@prisma/client",
    "@prisma/adapter-pg",
    "pg",
    "pdf-parse",
    "pdfjs-dist",
    "mupdf",
    "tesseract.js",
  ],
  outputFileTracingIncludes: {
    "**": [
      "./node_modules/tesseract.js/**",
      "./node_modules/tesseract.js-core/**",
      "./node_modules/mupdf/**",
    ],
  },
  agentRules: false,
  cacheComponents: true,
  partialPrefetching: true,
  deploymentId: process.env.RAILWAY_DEPLOYMENT_ID,
  reactCompiler: true,
  experimental: {
    turbopackRustReactCompiler: true,
    turbopackFileSystemCacheForBuild: false,
    turbopackGc: true,
    proxyClientMaxBodySize: "10mb",
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
  async headers() {
    const cspReportOnly = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ")

    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy-Report-Only",
            value: cspReportOnly,
          },
        ],
      },
    ]
  },
  async redirects() {
    return [
      {
        source: "/dashboard/contract-renewals",
        destination: "/dashboard/renewals",
        permanent: true,
      },
      {
        source: "/dashboard/analysis",
        destination: "/dashboard/analysis/prospective",
        permanent: false,
      },
      { source: "/admin", destination: "/admin/dashboard", permanent: false },
      { source: "/vendor", destination: "/vendor/dashboard", permanent: false },
      {
        source: "/dashboard/purchase-orders/new",
        destination: "/dashboard/purchase-orders",
        permanent: false,
      },
    ]
  },
}

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
})

export default withBundleAnalyzer(config)
