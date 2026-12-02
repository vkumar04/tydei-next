import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, resolve } from "node:path"

const REPO_ROOT = resolve(__dirname, "..")
const AI_DIR = join(REPO_ROOT, "lib", "ai")

type Violation = {
  file: string
  line: number
  col: number
  rule: string
  snippet: string
}

function findSchemaFiles(): string[] {
  const entries = readdirSync(AI_DIR)
  return entries
    .filter((name) => name.endsWith('-schemas.ts'))
    .map((name) => join(AI_DIR, name))
    .filter((p) => statSync(p).isFile())
}

function stripComments(line: string): string {
  const slashIdx = line.indexOf("//")
  const stripped = slashIdx >= 0 ? line.slice(0, slashIdx) : line
  return stripped.replace(/\/\*[\s\S]*?\*\//g, "")
}

const RULES: ReadonlyArray<{ name: string; regex: RegExp }> = [
  {
    name: ": any type annotation",
    regex: /:\s*any(?:\s|\||\)|,|=|;|\[|>|$)/,
  },
  {
    name: "as any cast",
    regex: /\bas\s+any\b/,
  },
  {
    name: "z.any() schema",
    regex: /\bz\s*\.\s*any\s*\(/,
  },
]

function lintFile(path: string): Violation[] {
  const text = readFileSync(path, "utf8")
  const lines = text.split(/\r?\n/)
  const out: Violation[] = []

  let inBlockComment = false

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    let line = raw

    if (inBlockComment) {
      const endIdx = line.indexOf("*/")
      if (endIdx < 0) continue
      inBlockComment = false
      line = line.slice(endIdx + 2)
    }
    const openIdx = line.indexOf("/*")
    const closeIdx = line.indexOf("*/", openIdx + 2)
    if (openIdx >= 0 && closeIdx < 0) {
      line = line.slice(0, openIdx)
      inBlockComment = true
    }

    const code = stripComments(line)
    for (const rule of RULES) {
      const m = rule.regex.exec(code)
      if (m) {
        out.push({
          file: path,
          line: i + 1,
          col: (m.index ?? 0) + 1,
          rule: rule.name,
          snippet: raw.trim().slice(0, 160),
        })
      }
    }
  }

  return out
}

function main() {
  const files = findSchemaFiles()
  const violations: Violation[] = []
  for (const f of files) {
    violations.push(...lintFile(f))
  }

  if (violations.length === 0) {
    const rel = files.map((f) => f.replace(`${REPO_ROOT}/`, ""))
    // biome-ignore lint/suspicious/noConsole: CLI tool output
    console.log(
      `lint-ai-schema-describe: OK (${files.length} file${
        files.length === 1 ? "" : "s"
      } scanned: ${rel.join(", ") || "none"})`,
    )
    return
  }

  // biome-ignore lint/suspicious/noConsole: CLI tool output
  console.error(
    `lint-ai-schema-describe: FAIL — ${violations.length} violation(s)\n`,
  )
  for (const v of violations) {
    const rel = v.file.replace(`${REPO_ROOT}/`, "")
    // biome-ignore lint/suspicious/noConsole: CLI tool output
    console.error(`  ${rel}:${v.line}:${v.col}  [${v.rule}]  ${v.snippet}`)
  }
  // biome-ignore lint/suspicious/noConsole: CLI tool output
  console.error(
    `\nFix: replace 'any' with an explicit type (or z.unknown() for Zod) and re-run.`,
  )
  process.exit(1)
}

main()
