import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { displayContractNumber, normalizeContractNumber } from "../contract-number"

const ROOT = join(__dirname, "..", "..", "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "generated" || name === "__tests__") return []
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

describe("normalizeContractNumber", () => {
  it("trims and keeps a real contract number", () => {
    expect(normalizeContractNumber("  STK-2025-001 ")).toBe("STK-2025-001")
  })

  it("treats blank input as absent", () => {
    expect(normalizeContractNumber("")).toBeNull()
    expect(normalizeContractNumber("   ")).toBeNull()
    expect(normalizeContractNumber(null)).toBeNull()
    expect(normalizeContractNumber(undefined)).toBeNull()
  })

  it("refuses to store the contract's own id as its number", () => {
    expect(
      normalizeContractNumber("cms31q6tg1df10iqvarq4anj8", "cms31q6tg1df10iqvarq4anj8"),
    ).toBeNull()
  })
})

describe("displayContractNumber", () => {
  it("renders nothing when the contract has no number instead of falling back to the id", () => {
    expect(displayContractNumber({ id: "cms31nl2u1a2v0iqvgmpnehhg", contractNumber: null })).toBeNull()
  })

  it("hides a stored number that equals the contract id", () => {
    expect(
      displayContractNumber({
        id: "cms31q6tg1df10iqvarq4anj8",
        contractNumber: "cms31q6tg1df10iqvarq4anj8",
      }),
    ).toBeNull()
  })

  it("shows a real number", () => {
    expect(displayContractNumber({ id: "c1", contractNumber: "SN-2024-118" })).toBe("SN-2024-118")
  })
})

describe("contract number surfaces", () => {
  it("never fall back from contractNumber to an id", () => {
    const offenders = ["components", "lib", "app"]
      .flatMap((d) => sourceFiles(join(ROOT, d)))
      .filter((file) =>
        /contractNumber\s*(\|\||\?\?)\s*[\w.]*\bid\b/.test(readFileSync(file, "utf8")),
      )
      .map((file) => file.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })

  it("render the facility contracts list number through displayContractNumber", () => {
    const src = readFileSync(join(ROOT, "components/contracts/contract-columns.tsx"), "utf8")
    expect(src).toContain("displayContractNumber(row.original)")
  })
})
