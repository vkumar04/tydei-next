import ts from "@typescript/typescript6"

export const ALLOWED_COMMENT_PREFIXES = [
  "eslint-disable",
  "eslint-enable",
  "oxlint-disable",
  "oxlint-enable",
  "biome-ignore",
  "prettier-ignore",
  "@ts-expect-error",
  "@ts-ignore",
  "@ts-nocheck",
  "@vitest-environment",
  "@jsxImportSource",
  "#__PURE__",
  "@__PURE__",
  "webpackIgnore",
  "turbopackIgnore",
  "auth-scope-scanner-skip:",
  "read-only-guard-skip:",
  "schema-scanner-skip:",
  "redirect-swallow-skip",
] as const

export const SCANNER_MARKERS = [
  "auth-scope-scanner-skip:",
  "read-only-guard-skip:",
  "schema-scanner-skip:",
  "redirect-swallow-skip",
] as const

export function isScannerMarker(text: string): boolean {
  const body = commentBody(text)
  return SCANNER_MARKERS.some((marker) => body.startsWith(marker))
}

export const SCRIPT_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const

export const EXCLUDED_PATH_PREFIXES = [
  "prisma/migrations/",
  "lib/generated/",
  ".next/",
  "node_modules/",
] as const

export type SourceComment = {
  pos: number
  end: number
  text: string
  allowed: boolean
  jsxExpression?: { pos: number; end: number }
}

export function commentBody(text: string): string {
  if (text.startsWith("//")) return text.replace(/^\/\/\/?/, "").trim()
  return text
    .replace(/^\/\*+/, "")
    .replace(/\*+\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*?\s?/, ""))
    .join("\n")
    .trim()
}

export function isAllowedComment(text: string): boolean {
  if (/^\/\/\/\s*<reference\s/.test(text)) return true
  if (/^\/\/\/\s*<amd-/.test(text)) return true
  const body = commentBody(text)
  if (body.includes("\n")) return false
  return ALLOWED_COMMENT_PREFIXES.some((prefix) => {
    if (!body.startsWith(prefix)) return false
    const next = body.charAt(prefix.length)
    return prefix.endsWith(":") || next === "" || /[\s:-]/.test(next)
  })
}

export function isInScope(relPath: string): boolean {
  if (EXCLUDED_PATH_PREFIXES.some((prefix) => relPath.startsWith(prefix))) return false
  return SCRIPT_EXTENSIONS.some((ext) => relPath.endsWith(ext)) || relPath.endsWith(".css")
}

function scriptKind(fileName: string): ts.ScriptKind {
  if (fileName.endsWith(".tsx")) return ts.ScriptKind.TSX
  if (fileName.endsWith(".ts") || fileName.endsWith(".mts") || fileName.endsWith(".cts")) return ts.ScriptKind.TS
  if (fileName.endsWith(".jsx")) return ts.ScriptKind.JSX
  return ts.ScriptKind.JS
}

export function parseSource(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind(fileName))
}

export function parseErrors(sf: ts.SourceFile): string[] {
  const diagnostics = (sf as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? []
  return diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
}

function isJsDocNode(node: ts.Node): boolean {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode
}

function isCommentOnlyJsxExpression(node: ts.Node): node is ts.JsxExpression {
  return ts.isJsxExpression(node) && node.expression === undefined
}

export function scriptComments(fileName: string, text: string): SourceComment[] {
  const sf = parseSource(fileName, text)
  const errors = parseErrors(sf)
  if (errors.length > 0) throw new Error(`${fileName}: cannot parse: ${errors.join("; ")}`)
  const found = new Map<number, SourceComment>()
  const jsxOwners = new Map<number, { pos: number; end: number }>()

  const record = (pos: number, owner?: { pos: number; end: number }) => {
    const ranges = [...(ts.getTrailingCommentRanges(text, pos) ?? []), ...(ts.getLeadingCommentRanges(text, pos) ?? [])]
    for (const range of ranges) {
      if (found.has(range.pos)) continue
      const commentText = text.slice(range.pos, range.end)
      const comment: SourceComment = {
        pos: range.pos,
        end: range.end,
        text: commentText,
        allowed: isAllowedComment(commentText),
      }
      const jsxOwner = owner ?? jsxOwners.get(pos)
      if (jsxOwner) comment.jsxExpression = jsxOwner
      found.set(range.pos, comment)
    }
  }

  const visit = (node: ts.Node) => {
    if (isJsDocNode(node)) return
    if (node.kind === ts.SyntaxKind.JsxText) return
    if (isCommentOnlyJsxExpression(node)) {
      const close = node.getChildren(sf).find((child) => child.kind === ts.SyntaxKind.CloseBraceToken)
      if (close) jsxOwners.set(close.getFullStart(), { pos: node.getStart(sf), end: node.getEnd() })
    }
    const children = node.getChildren(sf)
    if (children.length === 0) {
      record(node.getFullStart())
      return
    }
    for (const child of children) visit(child)
  }
  visit(sf)
  record(sf.endOfFileToken.getFullStart())
  return [...found.values()].sort((a, b) => a.pos - b.pos)
}

export function cssComments(text: string): SourceComment[] {
  const comments: SourceComment[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' || ch === "'") {
      i++
      while (i < text.length && text[i] !== ch) {
        if (text[i] === "\\") i++
        i++
      }
      i++
      continue
    }
    if ((ch === "u" || ch === "U") && text.slice(i, i + 4).toLowerCase() === "url(" && !/[\w-]/.test(text[i - 1] ?? "")) {
      let j = i + 4
      while (j < text.length && /\s/.test(text[j]!)) j++
      if (text[j] === '"' || text[j] === "'") {
        i = j
        continue
      }
      while (j < text.length && text[j] !== ")" && text[j] !== "\n") {
        if (text[j] === "\\" && text[j + 1] !== "\n") j++
        j++
      }
      i = text[j] === ")" ? j + 1 : i + 4
      continue
    }
    if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2)
      const end = close === -1 ? text.length : close + 2
      const commentText = text.slice(i, end)
      comments.push({ pos: i, end, text: commentText, allowed: isAllowedComment(commentText) })
      i = end
      continue
    }
    i++
  }
  return comments
}

type Heredoc = { delimiter: string; stripTabs: boolean }

type ShellContext = "dq" | "sq" | "ansi" | "cmd" | "paren" | "brace" | "arith" | "bt"

const SHELL_WORD_BREAK = /[\s;&|()<>]/
const CASE_PATTERN_AFTER_PAREN = /^#[^\s()]*\)/

function heredocAt(line: string, i: number): { heredoc: Heredoc; next: number } | null {
  if (line[i] !== "<" || line[i + 1] !== "<" || line[i + 2] === "<" || line[i - 1] === "<") return null
  let j = i + 2
  const stripTabs = line[j] === "-"
  if (stripTabs) j++
  while (line[j] === " " || line[j] === "\t") j++
  const match = /^(?:'([^']+)'|"([^"]+)"|\\?([A-Za-z_][\w-]*))/.exec(line.slice(j))
  if (!match) return null
  return { heredoc: { delimiter: match[1] ?? match[2] ?? match[3]!, stripTabs }, next: j + match[0].length }
}

function opensExpansion(line: string, i: number, stack: ShellContext[]): number {
  if (line[i] !== "$") return 0
  if (line[i + 1] === "(" && line[i + 2] === "(") {
    stack.push("arith")
    return 3
  }
  if (line[i + 1] === "(") {
    stack.push("cmd")
    return 2
  }
  if (line[i + 1] === "{") {
    stack.push("brace")
    return 2
  }
  return 0
}

function scanShellLine(
  line: string,
  stack: ShellContext[],
): { commentAt: number | null; heredocs: Heredoc[] } {
  const heredocs: Heredoc[] = []
  let i = 0
  while (i < line.length) {
    const ch = line[i]!
    const top = stack[stack.length - 1]
    if (top === "sq") {
      if (ch === "'") stack.pop()
      i++
      continue
    }
    if (top === "ansi") {
      if (ch === "\\") i += 2
      else {
        if (ch === "'") stack.pop()
        i++
      }
      continue
    }
    if (top === "dq") {
      if (ch === "\\") {
        i += 2
        continue
      }
      if (ch === '"') {
        stack.pop()
        i++
        continue
      }
      if (ch === "`") {
        stack.push("bt")
        i++
        continue
      }
      const opened = opensExpansion(line, i, stack)
      i += opened > 0 ? opened : 1
      continue
    }
    if (ch === "\\") {
      i += 2
      continue
    }
    if (ch === "$" && line[i + 1] === "'") {
      stack.push("ansi")
      i += 2
      continue
    }
    if (ch === "'" || ch === '"') {
      stack.push(ch === "'" ? "sq" : "dq")
      i++
      continue
    }
    const opened = opensExpansion(line, i, stack)
    if (opened > 0) {
      i += opened
      continue
    }
    if (top === "arith") {
      if (ch === "(") stack.push("paren")
      else if (ch === ")" && line[i + 1] === ")") {
        stack.pop()
        i += 2
        continue
      }
      i++
      continue
    }
    if (top === "brace") {
      if (ch === "}") stack.pop()
      i++
      continue
    }
    if (ch === "`") {
      if (top === "bt") stack.pop()
      else stack.push("bt")
      i++
      continue
    }
    if (ch === "(" && line[i + 1] === "(" && (i === 0 || SHELL_WORD_BREAK.test(line[i - 1]!))) {
      stack.push("arith")
      i += 2
      continue
    }
    if (ch === "(" && (top === "cmd" || top === "paren")) {
      stack.push("paren")
      i++
      continue
    }
    if (ch === ")" && (top === "cmd" || top === "paren")) {
      stack.pop()
      i++
      continue
    }
    if (ch === "#" && (i === 0 || SHELL_WORD_BREAK.test(line[i - 1]!))) {
      if (line[i - 1] === "(" && CASE_PATTERN_AFTER_PAREN.test(line.slice(i))) {
        i++
        continue
      }
      return { commentAt: i, heredocs }
    }
    const here = heredocAt(line, i)
    if (here) {
      heredocs.push(here.heredoc)
      i = here.next
      continue
    }
    i++
  }
  return { commentAt: null, heredocs }
}

export function shellCommentLines(text: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = []
  const pending: Heredoc[] = []
  const stack: ShellContext[] = []
  text.split("\n").forEach((raw, i) => {
    const line = raw.replace(/\r$/, "")
    const open = pending[0]
    if (open) {
      if ((open.stripTabs ? line.replace(/^\t+/, "") : line) === open.delimiter) pending.shift()
      return
    }
    if (i === 0 && line.startsWith("#!")) return
    const scanned = scanShellLine(line, stack)
    if (scanned.commentAt !== null) out.push({ line: i + 1, text: line.trim() })
    pending.push(...scanned.heredocs)
  })
  return out
}

export function sourceComments(fileName: string, text: string): SourceComment[] {
  return fileName.endsWith(".css") ? cssComments(text) : scriptComments(fileName, text)
}

export function jsxTextValue(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/)
  if (lines.length === 1) return raw
  return lines
    .map((line, i) => {
      let value = line
      if (i > 0) value = value.replace(/^[ \t]+/, "")
      if (i < lines.length - 1) value = value.replace(/[ \t]+$/, "")
      return value
    })
    .filter((line) => line !== "")
    .join(" ")
}

function tokenText(node: ts.Node, sf: ts.SourceFile): string {
  return node.kind === ts.SyntaxKind.JsxText ? jsxTextValue(node.getText(sf)) : node.getText(sf)
}

export function codeTokens(fileName: string, text: string): string[] {
  const sf = parseSource(fileName, text)
  const tokens: string[] = []
  let jsxRun: string | null = null
  const flush = () => {
    if (jsxRun !== null && jsxRun !== "") tokens.push(`${ts.SyntaxKind.JsxText}:${jsxRun}`)
    jsxRun = null
  }
  const visit = (node: ts.Node) => {
    if (isJsDocNode(node)) return
    if (isCommentOnlyJsxExpression(node)) return
    if (node.kind === ts.SyntaxKind.JsxText) {
      jsxRun = (jsxRun ?? "") + jsxTextValue(node.getText(sf))
      return
    }
    const children = node.getChildren(sf)
    if (children.length === 0) {
      if (node.kind === ts.SyntaxKind.EndOfFileToken) return
      flush()
      tokens.push(`${node.kind}:${node.getText(sf)}`)
      return
    }
    for (const child of children) visit(child)
  }
  visit(sf)
  flush()
  return tokens
}

const LITERAL_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.JsxText,
])

export function literalTokens(fileName: string, text: string): string[] {
  const sf = parseSource(fileName, text)
  const literals: string[] = []
  const visit = (node: ts.Node) => {
    if (isJsDocNode(node)) return
    if (LITERAL_KINDS.has(node.kind)) {
      const value = tokenText(node, sf)
      if (node.kind !== ts.SyntaxKind.JsxText || value !== "") literals.push(`${node.kind}:${value}`)
    }
    for (const child of node.getChildren(sf)) visit(child)
  }
  visit(sf)
  return literals.sort()
}

type Span = { pos: number; end: number }

function removalSpans(comments: SourceComment[]): Span[] {
  const spans: Span[] = []
  const byJsx = new Map<string, SourceComment[]>()
  for (const comment of comments) {
    if (comment.jsxExpression) {
      const key = `${comment.jsxExpression.pos}:${comment.jsxExpression.end}`
      byJsx.set(key, [...(byJsx.get(key) ?? []), comment])
    } else if (!comment.allowed) {
      spans.push({ pos: comment.pos, end: comment.end })
    }
  }
  for (const group of byJsx.values()) {
    const owner = group[0]!.jsxExpression!
    if (group.every((c) => !c.allowed)) spans.push({ pos: owner.pos, end: owner.end })
    else for (const c of group) if (!c.allowed) spans.push({ pos: c.pos, end: c.end })
  }
  return spans.sort((a, b) => a.pos - b.pos)
}

const isWord = (ch: string | undefined) => ch !== undefined && /[\w$]/.test(ch)
const isHorizontalSpace = (ch: string | undefined) => ch === " " || ch === "\t"

function standaloneLineComment(text: string, comment: SourceComment): boolean {
  if (!comment.text.startsWith("//")) return false
  const lineStart = text.lastIndexOf("\n", comment.pos - 1) + 1
  return text.slice(lineStart, comment.pos).trim() === ""
}

function mergeMarkerContinuations(text: string, comments: SourceComment[]): { text: string; comments: SourceComment[] } {
  const replacements: { pos: number; end: number; text: string }[] = []
  for (let i = 0; i < comments.length; i++) {
    const marker = comments[i]!
    if (!marker.allowed || !isScannerMarker(marker.text) || !standaloneLineComment(text, marker)) continue
    let merged = marker.text.replace(/\s+$/, "")
    let j = i + 1
    let cursor = marker.end
    while (j < comments.length) {
      const next = comments[j]!
      if (next.allowed || !standaloneLineComment(text, next)) break
      const gap = text.slice(cursor, next.pos)
      if (!/^[ \t]*\r?\n[ \t]*$/.test(gap)) break
      merged += " " + next.text.replace(/^\/\/\s?/, "").trim()
      next.allowed = true
      next.text = ""
      cursor = next.end
      j++
    }
    if (j > i + 1) replacements.push({ pos: marker.pos, end: cursor, text: merged })
    i = j - 1
  }
  if (replacements.length === 0) return { text, comments }
  let out = text
  for (const r of [...replacements].reverse()) out = out.slice(0, r.pos) + r.text + out.slice(r.end)
  return { text: out, comments: [] }
}

export function stripComments(fileName: string, original: string): string {
  const merged = mergeMarkerContinuations(original, sourceComments(fileName, original))
  const text = merged.text
  const comments = merged.text === original ? merged.comments : sourceComments(fileName, text)
  const spans = removalSpans(comments)
  if (spans.length === 0) return text

  const removed = new Uint8Array(text.length)
  for (const span of spans) removed.fill(1, span.pos, span.end)

  const lines: { start: number; end: number }[] = []
  let lineStart = 0
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === "\n") {
      lines.push({ start: lineStart, end: i })
      lineStart = i + 1
    }
  }

  const out: string[] = []
  let deletedSinceEmit = false
  let emittedAny = false

  const emit = (line: string) => {
    const blank = line.trim() === ""
    if (blank && deletedSinceEmit) {
      if (!emittedAny) return
      const last = out[out.length - 1]!
      if (last.trim() === "") return
      if (/[{([]\s*$/.test(last)) return
    }
    if (!blank && deletedSinceEmit && /^\s*[})\]]/.test(line) && out.length > 0 && out[out.length - 1]!.trim() === "") {
      out.pop()
    }
    out.push(line)
    emittedAny = true
    deletedSinceEmit = false
  }

  for (const { start, end } of lines) {
    let touched = false
    let onlySpaceLeft = true
    for (let i = start; i < end; i++) {
      if (removed[i]) touched = true
      else if (!isHorizontalSpace(text[i]) && text[i] !== "\r") onlySpaceLeft = false
    }
    if (!touched) {
      emit(text.slice(start, end))
      continue
    }
    if (onlySpaceLeft) {
      deletedSinceEmit = true
      continue
    }
    let line = ""
    let i = start
    while (i < end) {
      if (!removed[i]) {
        line += text[i]
        i++
        continue
      }
      let j = i
      while (j < end && removed[j]) j++
      let k = j
      while (k < end && isHorizontalSpace(text[k]) && !removed[k]) k++
      const restBlank = (() => {
        for (let m = j; m < end; m++) if (!removed[m] && !isHorizontalSpace(text[m]) && text[m] !== "\r") return false
        return true
      })()
      const lineSoFarBlank = line.trim() === ""
      if (restBlank) {
        line = line.replace(/[ \t]+$/, "")
        i = end
        continue
      }
      if (lineSoFarBlank || isHorizontalSpace(line[line.length - 1]) || /[([{]/.test(line[line.length - 1] ?? "")) {
        if (!lineSoFarBlank && /[)\]},;]/.test(text[k] ?? "")) line = line.replace(/[ \t]+$/, "")
        i = k
        continue
      }
      if (isWord(line[line.length - 1]) && isWord(text[j])) line += " "
      i = j
    }
    emit(line)
  }

  let result = out.join("\n")
  if (text.endsWith("\n")) result = result.replace(/\n*$/, "\n")
  return result
}
