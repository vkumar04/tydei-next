import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const REPO_ROOT = path.resolve(__dirname, "../..")
const SCANNED_DIRS = ["app/", "components/", "lib/", "hooks/", "emails/"]
const TEST_FILE = /(__tests__\/|\.test\.|\.spec\.)/

const DATE_ONLY_FIELDS = [
  "billingPeriodEnd",
  "billingPeriodStart",
  "collectionDate",
  "creditDate",
  "dataDate",
  "dateOfSurgery",
  "effectiveDate",
  "effectiveEnd",
  "effectiveStart",
  "expirationDate",
  "invoiceDate",
  "maxTransactionDate",
  "minTransactionDate",
  "orderDate",
  "patientDob",
  "paymentDate",
  "payPeriodEnd",
  "payPeriodStart",
  "periodEnd",
  "periodStart",
  "procedureDate",
  "transactionDate",
  "minPODate",
  "maxPODate",
]

const ROW_DATE_ALIASES: ReadonlyArray<{ file: RegExp; field: string }> = [
  { file: /components\/facility\/case-costing\/case-list-columns\.tsx$/, field: "date" },
]

const FIELD = `(?:${DATE_ONLY_FIELDS.join("|")})`
const LOCAL_FORMATTERS: readonly RegExp[] = [
  new RegExp(`\\bformatDate\\([^)]*\\b${FIELD}\\b`),
  new RegExp(`\\bformat\\(\\s*new Date\\([^)]*\\b${FIELD}\\b`),
  new RegExp(`\\b${FIELD}\\b[^;]*\\.toLocaleDateString\\((?![^)]*timeZone)`),
]

function importsSharedLocalFormatter(text: string): boolean {
  return (
    /import\s*\{[^}]*\bformatDate\b[^}]*\}\s*from\s*["']@\/lib\/formatting["']/.test(text) ||
    /import\s*\{[^}]*\bformat\b[^}]*\}\s*from\s*["']date-fns["']/.test(text) ||
    /toLocaleDateString/.test(text)
  )
}

function aliasFormatters(rel: string): RegExp[] {
  return ROW_DATE_ALIASES.filter((a) => a.file.test(rel)).map(
    (a) => new RegExp(`\\bformatDate\\(\\s*row\\.original\\.${a.field}\\b`),
  )
}

export function localFormatOfDateOnlyField(
  text: string,
  rel = "",
): Array<{ line: number; text: string }> {
  if (!importsSharedLocalFormatter(text)) return []
  const patterns = [...LOCAL_FORMATTERS, ...aliasFormatters(rel)]
  const hits: Array<{ line: number; text: string }> = []
  text.split("\n").forEach((raw, i) => {
    if (patterns.some((re) => re.test(raw))) {
      hits.push({ line: i + 1, text: raw.trim() })
    }
  })
  return hits
}

function candidateFiles(): string[] {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  )
  return out
    .split("\n")
    .filter(
      (rel) =>
        rel !== "" &&
        /\.(ts|tsx)$/.test(rel) &&
        SCANNED_DIRS.some((d) => rel.startsWith(d)) &&
        !rel.startsWith("lib/generated/") &&
        !TEST_FILE.test(rel) &&
        existsSync(path.join(REPO_ROOT, rel)),
    )
}

describe("date-only columns are formatted in UTC", () => {
  it("flags the local-time formatters on a date-only field", () => {
    const shared = `import { formatDate } from "@/lib/formatting"\n`
    expect(localFormatOfDateOnlyField(`${shared}formatDate(row.dateOfSurgery)`)).toHaveLength(1)
    expect(localFormatOfDateOnlyField(`${shared}formatDate(c.expirationDate)`)).toHaveLength(1)
    expect(
      localFormatOfDateOnlyField(
        `import { format } from "date-fns"\nformat(new Date(minPODate), "MMM d")`,
      ),
    ).toHaveLength(1)
    expect(
      localFormatOfDateOnlyField(`new Date(r.periodEnd).toLocaleDateString("en-US")`),
    ).toHaveLength(1)
    expect(
      localFormatOfDateOnlyField(
        `${shared}formatDate(row.original.dateOfSurgery)`,
      ),
    ).toHaveLength(1)
    expect(
      localFormatOfDateOnlyField(
        `${shared}cell: ({ row }) => formatDate(row.original.date),`,
        "components/facility/case-costing/case-list-columns.tsx",
      ),
    ).toHaveLength(1)
    expect(
      localFormatOfDateOnlyField(
        `${shared}cell: ({ row }) => formatDate(row.original.date),`,
        "components/admin/invoice-table.tsx",
      ),
    ).toEqual([])
  })

  it("passes UTC formatting, timestamps and local helpers", () => {
    const shared = `import { formatDate, formatCalendarDate } from "@/lib/formatting"\n`
    expect(localFormatOfDateOnlyField(`${shared}formatCalendarDate(c.expirationDate)`)).toEqual([])
    expect(localFormatOfDateOnlyField(`${shared}formatDate(row.createdAt)`)).toEqual([])
    expect(
      localFormatOfDateOnlyField(
        `new Date(r.periodEnd).toLocaleDateString("en-US", { timeZone: "UTC" })`,
      ),
    ).toEqual([])
    expect(
      localFormatOfDateOnlyField(
        `function formatDate(d: Date) { return d.toISOString() }\nformatDate(c.effectiveDate)`,
      ),
    ).toEqual([])
  })

  it("no file formats a @db.Date column in the viewer's local time zone", () => {
    const offenders: string[] = []
    for (const rel of candidateFiles()) {
      const text = readFileSync(path.join(REPO_ROOT, rel), "utf8")
      for (const hit of localFormatOfDateOnlyField(text, rel)) {
        offenders.push(`${rel}:${hit.line}  ${hit.text}`)
      }
    }
    expect(
      offenders,
      `Date-only (@db.Date) values are stored at UTC midnight; formatDate / date-fns format / toLocaleDateString without timeZone show the previous day west of UTC. Use formatCalendarDate or formatDateRange:\n${offenders.join("\n")}`,
    ).toEqual([])
  })
})
