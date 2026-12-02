import { readFileSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { codeTokens, isInScope, literalTokens, stripComments } from "../tests/support/source-comments"

function main() {
  const args = process.argv.slice(2)
  const check = args.includes("--check")
  const files = args.filter((a) => !a.startsWith("--"))
  const targets =
    files.length > 0
      ? files
      : execFileSync("git", ["ls-files"], { encoding: "utf8" })
          .split("\n")
          .filter((f) => f && isInScope(f))
  let changed = 0
  const problems: string[] = []
  for (const file of targets) {
    const before = readFileSync(file, "utf8")
    const after = stripComments(file, before)
    if (after === before) continue
    changed++
    const problemsBefore = problems.length
    if (!file.endsWith(".css")) {
      const a = codeTokens(file, before).join("\n")
      const b = codeTokens(file, after).join("\n")
      if (a !== b) problems.push(`${file}: code token stream changed`)
      const la = literalTokens(file, before).join("\n")
      const lb = literalTokens(file, after).join("\n")
      if (la !== lb) problems.push(`${file}: literal multiset changed`)
    }
    if (!check && problems.length === problemsBefore) writeFileSync(file, after)
  }
  console.log(`${check ? "would change" : "changed"} ${changed} files`)
  if (problems.length > 0) {
    console.error(problems.join("\n"))
    process.exit(1)
  }
}

if (import.meta.main) main()
