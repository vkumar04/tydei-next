import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import {
  ALLOWED_COMMENT_PREFIXES,
  codeTokens,
  isInScope,
  literalTokens,
  shellCommentLines,
  sourceComments,
  stripComments,
} from "@/tests/support/source-comments"

const REPO_ROOT = path.resolve(__dirname, "../..")

function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files"], { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
}

function lineOf(text: string, pos: number): number {
  return text.slice(0, pos).split("\n").length
}

function flagged(fileName: string, text: string): string[] {
  return sourceComments(fileName, text)
    .filter((c) => !c.allowed)
    .map((c) => c.text)
}

describe("no comments in code files", () => {
  it("every tracked code file is free of non-functional comments", () => {
    const offenders: string[] = []
    const files = trackedFiles().filter((rel) => isInScope(rel) && existsSync(path.join(REPO_ROOT, rel)))
    expect(files.length).toBeGreaterThan(1000)
    for (const rel of files) {
      const text = readFileSync(path.join(REPO_ROOT, rel), "utf8")
      for (const comment of sourceComments(rel, text)) {
        if (comment.allowed) continue
        offenders.push(`${rel}:${lineOf(text, comment.pos)}: ${comment.text.split("\n")[0]!.slice(0, 100)}`)
      }
    }
    expect(
      offenders,
      `Comments are not allowed in code files. Delete them; only lint/TS directives and scanner markers (${ALLOWED_COMMENT_PREFIXES.join(", ")}) may stay.\n${offenders.join("\n")}`,
    ).toEqual([])
  }, 30_000)

  it("shell scripts under scripts/ carry no comments beyond the shebang", () => {
    const offenders: string[] = []
    for (const rel of trackedFiles().filter((f) => f.startsWith("scripts/") && f.endsWith(".sh") && existsSync(path.join(REPO_ROOT, f)))) {
      for (const c of shellCommentLines(readFileSync(path.join(REPO_ROOT, rel), "utf8"))) {
        offenders.push(`${rel}:${c.line}: ${c.text.slice(0, 100)}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("keeps generated code, migrations and non-code files out of scope", () => {
    expect(isInScope("prisma/migrations/0_init/migration.sql")).toBe(false)
    expect(isInScope("prisma/migrations/x/helper.ts")).toBe(false)
    expect(isInScope("lib/generated/prisma/client.ts")).toBe(false)
    expect(isInScope("prisma/schema.prisma")).toBe(false)
    expect(isInScope("README.md")).toBe(false)
    expect(isInScope("package.json")).toBe(false)
    expect(isInScope("lib/actions/contracts.ts")).toBe(true)
    expect(isInScope("components/x.tsx")).toBe(true)
    expect(isInScope("postcss.config.mjs")).toBe(true)
    expect(isInScope("app/globals.css")).toBe(true)
    expect(isInScope("components/legacy.jsx")).toBe(true)
    expect(isInScope("scripts/tool.mts")).toBe(true)
    expect(isInScope("scripts/tool.cts")).toBe(true)
  })
})

describe("comment detection", () => {
  it("catches line, block, JSDoc and trailing comments", () => {
    const src = [
      "// line",
      "/* block */",
      "/**",
      " * jsdoc",
      " */",
      "export const a = 1 // trailing",
      "export const b = f(/* inline */ 2)",
    ].join("\n")
    expect(flagged("x.ts", src)).toEqual(["// line", "/* block */", "/**\n * jsdoc\n */", "// trailing", "/* inline */"])
  })

  it("catches JSX comment expressions and attribute comments", () => {
    const src = [
      "export const C = () => (",
      "  <div /* attr */ className=\"a\">",
      "    {/* jsx */}",
      "    <span>{x /* expr */}</span>",
      "  </div>",
      ")",
    ].join("\n")
    expect(flagged("x.tsx", src)).toEqual(["/* attr */", "/* jsx */", "/* expr */"])
  })

  it("ignores comment-like text in strings, templates, regexes and JSX text", () => {
    const src = [
      'const url = "http://example.com /* not */"',
      "const t = `// not ${url} /* not */`",
      "const r = /\\/\\/ not/g",
      "export const C = () => <p>// not a comment /* nor this */</p>",
    ].join("\n")
    expect(flagged("x.tsx", src)).toEqual([])
  })

  it("allows every directive and scanner marker", () => {
    const allowed = [
      "// eslint-disable-next-line no-console",
      "/* eslint-disable */",
      "// oxlint-disable-next-line jsx-a11y/no-autofocus -- reason",
      "// biome-ignore lint/suspicious/noConsole: reason",
      "// prettier-ignore",
      "// @ts-expect-error reason",
      "// @ts-ignore",
      "// @ts-nocheck",
      `/** @${"vitest"}-environment node */`,
      "/** @jsxImportSource react */",
      '/// <reference types="vitest" />',
      "// auth-scope-scanner-skip: reason",
      "// read-only-guard-skip: reason",
      "// schema-scanner-skip: reason",
      "// redirect-swallow-skip: reason",
    ]
    const src = [...allowed, "export const v = /*#__PURE__*/ f() + /*@__PURE__*/ g()", 'export const m = import(/* webpackIgnore: true */ "x")', 'export const n = import(/* turbopackIgnore: true */ "y")'].join("\n")
    expect(flagged("x.ts", src)).toEqual([])
    expect(sourceComments("x.ts", src).length).toBe(allowed.length + 4)
  })

  it("does not treat prose that mentions a marker as the marker", () => {
    const src = ["// auth-scope-scanner-skip comments are explained below", "// see read-only-guard-skip: elsewhere", "export const a = 1"].join("\n")
    expect(flagged("x.ts", src)).toHaveLength(2)
  })

  it("scans CSS block comments but not comment-like strings", () => {
    const src = ['a { content: "/* not */"; }', "/* real */", "b { color: red; }"].join("\n")
    expect(flagged("x.css", src)).toEqual(["/* real */"])
  })

  it("does not read an unquoted url() path as the start of a CSS comment", () => {
    const src = [
      "a { background: url(/img/*.png); }",
      "b { background: URL( /assets/*/x.svg ) no-repeat; }",
      'c { background: url("/img/*.png"); }',
      "d { mask: my-url(/x); }",
      "/* real */",
      "e { color: red; }",
    ].join("\n")
    expect(flagged("x.css", src)).toEqual(["/* real */"])
  })

  it("does not let an unclosed url( swallow the rest of the file", () => {
    const src = ["a { background: url(/img/x.png; }", "/* first */", "b { color: red; }", "/* second */"].join("\n")
    expect(flagged("x.css", src)).toEqual(["/* first */", "/* second */"])
  })

  it("parses .jsx, .mts and .cts files and catches their comments", () => {
    expect(flagged("x.jsx", "export const C = () => <div>{/* jsx */}</div> // tail")).toEqual(["/* jsx */", "// tail"])
    expect(flagged("x.mts", "export const a: number = 1 // tail")).toEqual(["// tail"])
    expect(flagged("x.cts", "/* lead */\nexport = 1")).toEqual(["/* lead */"])
  })
})

describe("shell comment detection", () => {
  const lines = (src: string) => shellCommentLines(src).map((c) => c.text)

  it("allows the shebang and catches whole-line comments", () => {
    expect(lines(["#!/usr/bin/env bash", "# whole line", "  # indented", "echo hi"].join("\n"))).toEqual(["# whole line", "# indented"])
  })

  it("catches trailing comments with and without spacing", () => {
    expect(lines(["echo a #comment", "echo b # comment", "echo c;# comment", "echo d&&#x", "echo e |#y"].join("\n"))).toEqual([
      "echo a #comment",
      "echo b # comment",
      "echo c;# comment",
      "echo d&&#x",
      "echo e |#y",
    ])
  })

  it("ignores # inside words, quotes, parameter expansions and escapes", () => {
    const src = [
      "echo foo#bar",
      "echo \"a # b\" 'c #d'",
      "echo $# ${#arr[@]} ${var#prefix} ${var##*/}",
      "echo \\#literal",
      "url=https://x.test/#frag",
      "echo \"multi",
      "line # still quoted\"",
    ].join("\n")
    expect(lines(src)).toEqual([])
  })

  it("does not flag # lines inside heredocs, including quoted and tab-stripped delimiters", () => {
    const src = [
      "cat <<EOF",
      "# heredoc body",
      "EOF",
      "cat <<'SQL' > out.sql",
      "-- x # y",
      "# z",
      "SQL",
      "cat <<-\"END\"",
      "\t# tabbed body",
      "\tEND",
      "echo after # real",
    ].join("\n")
    expect(lines(src)).toEqual(["echo after # real"])
  })

  it("does not treat a here-string as a heredoc", () => {
    expect(lines(["read -r x <<< \"$y\"", "# real"].join("\n"))).toEqual(["# real"])
  })

  it("ignores # inside a command substitution nested in double quotes", () => {
    const src = ['x="$(grep "foo # bar" f)"', 'y="$(echo "$(printf "%s" "a # b")")"', 'z="`echo "c # d"`"', "echo done # real"].join("\n")
    expect(lines(src)).toEqual(["echo done # real"])
  })

  it("keeps a comment that follows a command substitution spanning lines", () => {
    const src = ["x=$(", "  echo a # inner", ")", "echo b # outer"].join("\n")
    expect(lines(src)).toEqual(["echo a # inner", "echo b # outer"])
  })

  it("does not read a case pattern that starts with # as a comment", () => {
    const src = ['case "$line" in', "  (#*) continue ;;", "  (*) echo \"$line\" ;;", "esac # real"].join("\n")
    expect(lines(src)).toEqual(["esac # real"])
  })

  it("reads an unparenthesised #*) case pattern as the comment bash and zsh parse it as", () => {
    const src = ['case "$line" in', "  #*) continue ;;", "  *) echo \"$line\" ;;", "esac"].join("\n")
    expect(lines(src)).toEqual(["#*) continue ;;"])
  })

  it("honours escaped quotes inside ANSI-C quoting", () => {
    expect(lines(["echo $'it\\'s # x'", "echo $'tab\\t#y' # real"].join("\n"))).toEqual(["echo $'tab\\t#y' # real"])
  })

  it("ignores # inside a braced parameter expansion, even after a space", () => {
    expect(lines(["echo ${v:- #d}", 'echo "${v:-x #y}"', "echo ${v:-${w:- #z}} # real"].join("\n"))).toEqual([
      "echo ${v:-${w:- #z}} # real",
    ])
  })

  it("reads << inside arithmetic as a shift, not a heredoc, and still catches the comments after it", () => {
    const src = ["n=$((1<<n))", "# after shift", "(( m = 1 << 2 ))", "echo $m # real"].join("\n")
    expect(lines(src)).toEqual(["# after shift", "echo $m # real"])
  })
})

describe("stripComments", () => {
  const strip = (fileName: string, src: string) => {
    const out = stripComments(fileName, src)
    expect(codeTokens(fileName, out)).toEqual(codeTokens(fileName, src))
    expect(literalTokens(fileName, out)).toEqual(literalTokens(fileName, src))
    expect(flagged(fileName, out)).toEqual([])
    return out
  }

  it("removes comments without touching strings, templates or regexes", () => {
    const src = [
      "/**",
      " * doc",
      " */",
      "const s = `a",
      "",
      "",
      "",
      "b // kept ${x /* gone */}`",
      'const u = "http://x /* kept */" // gone',
      "const r = /\\/\\/ kept/",
      "const t = typeof/* gone */x",
      "",
    ].join("\n")
    expect(strip("x.ts", src)).toBe(
      ["const s = `a", "", "", "", "b // kept ${x}`", 'const u = "http://x /* kept */"', "const r = /\\/\\/ kept/", "const t = typeof x", ""].join("\n"),
    )
  })

  it("removes JSX comment expressions with their braces and keeps directives", () => {
    const src = [
      "export const C = () => (",
      "  <div>",
      "    {/* gone */}",
      "    {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}",
      "    <input autoFocus />",
      "    // jsx text stays",
      "  </div>",
      ")",
      "",
    ].join("\n")
    expect(strip("x.tsx", src)).toBe(
      [
        "export const C = () => (",
        "  <div>",
        "    {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}",
        "    <input autoFocus />",
        "    // jsx text stays",
        "  </div>",
        ")",
        "",
      ].join("\n"),
    )
  })

  it("collapses the blank lines a removed block leaves behind", () => {
    const src = ["function f() {", "  a()", "", "  // gone", "", "  b()", "", "  // gone", "}", ""].join("\n")
    expect(strip("x.ts", src)).toBe(["function f() {", "  a()", "", "  b()", "}", ""].join("\n"))
  })

  it("leaves no trailing whitespace where a trailing comment was", () => {
    expect(strip("x.ts", "f(a, /* gone */ \nb)\n")).toBe("f(a,\nb)\n")
  })

  it("folds a wrapped scanner-marker reason onto the marker line", () => {
    const src = ["// auth-scope-scanner-skip: first half", "// second half", "prisma.x.findUnique({ where: { id } })", ""].join("\n")
    expect(strip("x.ts", src)).toBe(["// auth-scope-scanner-skip: first half second half", "prisma.x.findUnique({ where: { id } })", ""].join("\n"))
  })
})
