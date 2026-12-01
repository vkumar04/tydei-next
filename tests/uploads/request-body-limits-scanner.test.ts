import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { config as proxyConfig } from "@/proxy"

const ROOT = join(import.meta.dirname, "..", "..")
const API_DIR = join(ROOT, "app", "api")
const MB = 1024 * 1024
const ACTION_LIMIT_CEILING = 10 * MB

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (entry === "route.ts") out.push(full)
  }
  return out
}

function toUrlPath(file: string): string {
  const rel = relative(join(ROOT, "app"), file).split(sep).slice(0, -1)
  return "/" + rel.map((seg) => (seg.startsWith("[...") ? "x/y" : seg.startsWith("[") ? "id-1" : seg)).join("/")
}

function parseSize(value: string): number {
  const m = /^(\d+)(kb|mb)$/.exec(value)
  if (!m) throw new Error(`unparseable size ${value}`)
  return Number(m[1]) * (m[2] === "mb" ? MB : 1024)
}

const apiMatcher = proxyConfig.matcher.find((m) => m.startsWith("/api/"))
if (!apiMatcher) throw new Error("proxy matcher has no /api/ entry")
const apiRegex = new RegExp(`^${apiMatcher}$`)

const routes = walk(API_DIR).map((file) => ({
  file: relative(ROOT, file),
  path: toUrlPath(file),
  src: readFileSync(file, "utf8"),
}))

const unproxiedWriters = routes.filter(
  (r) => !apiRegex.test(r.path) && /export\s+(async\s+function|const)\s+(POST|PUT|PATCH)\b/.test(r.src),
)

const authenticatedUploads = unproxiedWriters.filter(
  (r) => r.path.startsWith("/api/import-") || r.path === "/api/parse-file" || r.path.startsWith("/api/ai/"),
)

const RAW_BODY_READ = /\b(request|req)\.(formData|json|text|arrayBuffer|blob)\(\)/

describe("request body limits", () => {
  const nextConfig = readFileSync(join(ROOT, "next.config.ts"), "utf8")

  it("keeps the server-action body limit and the proxy clone limit at or under 10MB and equal", () => {
    const action = /bodySizeLimit:\s*"([^"]+)"/.exec(nextConfig)?.[1]
    const proxy = /proxyClientMaxBodySize:\s*"([^"]+)"/.exec(nextConfig)?.[1]
    expect(action, "serverActions.bodySizeLimit must be set").toBeTruthy()
    expect(proxy, "proxyClientMaxBodySize must be set").toBeTruthy()
    expect(parseSize(action!)).toBeLessThanOrEqual(ACTION_LIMIT_CEILING)
    expect(parseSize(proxy!)).toBe(parseSize(action!))
  })

  it("finds the routes it guards", () => {
    expect(routes.length).toBeGreaterThan(20)
    expect(routes.some((r) => r.path === "/api/import-cog")).toBe(true)
  })

  it("routes the large upload handlers around the proxy so their bodies are not cloned", () => {
    for (const path of [
      "/api/import-cog",
      "/api/import-pricing",
      "/api/import-pricing-files",
      "/api/import-vendor-cog",
      "/api/import-case-costing",
      "/api/parse-file",
      "/api/ai/extract-contract",
      "/api/ai/extract-contract/stream",
      "/api/ai/classify-document",
      "/api/ai/document-text",
    ]) {
      expect(apiRegex.test(path), `${path} must be excluded from the proxy matcher`).toBe(false)
    }
    for (const path of ["/api/ai/chat", "/api/reports/pdf", "/api/cog/export", "/api/notifications"]) {
      expect(apiRegex.test(path), `${path} must stay behind the proxy`).toBe(true)
    }
  })

  for (const route of unproxiedWriters) {
    it(`${route.file} reads its body through a bounded reader`, () => {
      expect(RAW_BODY_READ.test(route.src), `${route.file} is outside the proxy; read the body with readFormDataWithin / readJsonWithin / readTextWithin`).toBe(false)
      expect(/read(FormData|Json|Text)Within\(/.test(route.src)).toBe(true)
    })
  }

  for (const route of authenticatedUploads) {
    it(`${route.file} authenticates before reading the body`, () => {
      const postAt = route.src.search(/export\s+async\s+function\s+POST\b/)
      expect(postAt).toBeGreaterThan(-1)
      const handler = route.src.slice(postAt)
      const readers = [...route.src.slice(0, postAt).matchAll(/async\s+function\s+(\w+)\s*\([^)]*\)[^{]*\{/g)]
        .filter((m) => {
          const start = (m.index ?? 0) + m[0].length
          const next = route.src.slice(start, postAt).search(/\n(async\s+)?function\s/)
          const body = route.src.slice(start, next === -1 ? postAt : start + next)
          return /read(FormData|Json|Text)Within\(/.test(body)
        })
        .map((m) => m[1])
      const firstRead = Math.min(
        ...[/read(FormData|Json|Text)Within\(/, ...readers.map((name) => new RegExp(`\\b${name}\\(`))]
          .map((re) => handler.search(re))
          .filter((i) => i > -1),
      )
      const sessionAt = handler.search(/auth\.api\.getSession\(/)
      expect(sessionAt).toBeGreaterThan(-1)
      expect(Number.isFinite(firstRead), "POST must read its body through a bounded reader").toBe(true)
      expect(firstRead).toBeGreaterThan(sessionAt)
    })
  }
})
