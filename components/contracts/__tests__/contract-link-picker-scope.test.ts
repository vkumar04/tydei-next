import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import {
  CONTRACT_LINK_PAGE_SIZE,
  contractLinkCapNotice,
  contractLinkQueryArgs,
  describeComplianceScope,
  describeMarketShareScope,
} from "@/components/contracts/contract-form"

const SRC = path.resolve(
  __dirname,
  "../../../components/contracts/contract-form.tsx",
)
const src = readFileSync(SRC, "utf8")
const code = src
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:])\/\/.*$/gm, "$1")

describe("linked-contract picker — the list is server-searched", () => {
  it("no longer hard-codes a 100-row page and ignores the rest", () => {
    expect(code).not.toMatch(/getContracts\(\{ pageSize: 100 \}\)/)
    expect(code).toMatch(/getContracts\(contractLinkQueryArgs\(linkSearchTerm\)\)/)
  })

  it("reads `total`, the number the old picker threw away", () => {
    expect(code).toMatch(/contractsData\?\.total/)
  })

  it("sends the search term to the server instead of filtering the page", () => {
    expect(code).not.toMatch(/linkOptions\.filter\(/)
    expect(code).toMatch(/queryFn: \(\) => getContracts\(contractLinkQueryArgs\(/)
  })

  it("keeps the search term under the factory's key prefix", () => {
    expect(code).toMatch(
      /queryKey: \[\.\.\.queryKeys\.contracts\.linkOptions\(\), linkSearchTerm\]/,
    )
  })

  it("debounces so one keystroke is not one heavy getContracts call", () => {
    expect(code).toMatch(/useDebouncedValue\(linkSearch, \d+\)/)
  })

  it("uses a searchable combobox, not a Select the user cannot type into", () => {
    const field = src.match(/<Field label="Related Contract">[\s\S]*?<\/Field>/)
    expect(field, "the Related Contract field must still exist").not.toBe(null)
    expect(field![0]).toMatch(/<CommandInput/)
    expect(field![0]).not.toMatch(/<SelectTrigger/)
    expect(field![0]).toMatch(/shouldFilter=\{false\}/)
  })

  it("renders the cap notice inside the picker", () => {
    expect(code).toMatch(/const linkCapNotice = contractLinkCapNotice\(/)
    expect(src).toMatch(/\{linkCapNotice && \(/)
  })

  it("carries the selected contract's label with its id", () => {
    expect(code).toMatch(/setLinkedContract\(\{ id: c\.id, name: c\.name \}\)/)
    expect(code).toMatch(/linkedContract\?\.name \?\?/)
  })
})

describe("contractLinkQueryArgs", () => {
  it("asks for one page, well under the schema's max of 100", () => {
    expect(contractLinkQueryArgs("").pageSize).toBe(CONTRACT_LINK_PAGE_SIZE)
    expect(CONTRACT_LINK_PAGE_SIZE).toBeLessThanOrEqual(100)
  })

  it("omits `search` entirely when the box is empty or blank", () => {
    expect(contractLinkQueryArgs("")).not.toHaveProperty("search")
    expect(contractLinkQueryArgs("   ")).not.toHaveProperty("search")
  })

  it("passes a trimmed term through to the server", () => {
    expect(contractLinkQueryArgs("  Stryker Mako ")).toEqual({
      search: "Stryker Mako",
      pageSize: CONTRACT_LINK_PAGE_SIZE,
    })
  })
})

describe("contractLinkCapNotice", () => {
  it("stays quiet when the page holds every match", () => {
    expect(contractLinkCapNotice(20, 20, "")).toBeNull()
    expect(contractLinkCapNotice(2, 2, "")).toBeNull()
    expect(contractLinkCapNotice(0, 0, "stryker")).toBeNull()
  })

  it("names the loaded count, the true total, and the remainder", () => {
    const notice = contractLinkCapNotice(25, 137, "")
    expect(notice).not.toBeNull()
    expect(notice).toContain("25")
    expect(notice).toContain("137")
    expect(notice).toContain("112")
  })

  it("says the search is not scoped to the visible list", () => {
    expect(contractLinkCapNotice(25, 137, "")).toMatch(
      /search runs across every contract/,
    )
  })

  it("distinguishes a filtered total from the whole set", () => {
    expect(contractLinkCapNotice(25, 40, "plate")).toContain(
      "matching contracts",
    )
    expect(contractLinkCapNotice(25, 40, "")).not.toContain("matching")
  })
})

const METRICS = {
  cogRowsOnContract: 412,
  cogRowsTotal: 1138,
  vendorSpendInCategories: 105_000,
  totalSpendInCategories: 3_290_000,
  windowStart: "2025-01-01T00:00:00.000Z",
  windowEnd: "2026-07-28T00:00:00.000Z",
}

describe("describeComplianceScope", () => {
  it("names the vendor the denominator is restricted to", () => {
    const text = describeComplianceScope(METRICS)
    expect(text).toContain("412")
    expect(text).toContain("1,138")
    expect(text).toMatch(/for this vendor/)
    expect(text).toMatch(/contract's categories/)
  })

  it("states the window both numbers were measured over", () => {
    expect(describeComplianceScope(METRICS)).toContain(
      "Jan 1, 2025 – Jul 28, 2026",
    )
  })

  it("survives a zero denominator without inventing a scope", () => {
    const text = describeComplianceScope({
      ...METRICS,
      cogRowsOnContract: 0,
      cogRowsTotal: 0,
    })
    expect(text).toContain("From 0 of 0 COG rows")
  })
})

describe("describeMarketShareScope", () => {
  it("says the denominator is every vendor's spend, at this facility", () => {
    const text = describeMarketShareScope(METRICS)
    expect(text).not.toBeNull()
    expect(text).toContain("$105,000")
    expect(text).toContain("$3,290,000")
    expect(text).toMatch(/all vendors in those categories at this facility/)
    expect(text).toContain("Jan 1, 2025 – Jul 28, 2026")
  })

  it("returns null rather than a 0-denominator ratio", () => {
    expect(
      describeMarketShareScope({
        ...METRICS,
        vendorSpendInCategories: 0,
        totalSpendInCategories: 0,
      }),
    ).toBeNull()
  })

  it("is wired into the form instead of the old inline template", () => {
    expect(code).toMatch(/describeComplianceScope\(metricsQuery\.data\)/)
    expect(code).toMatch(/describeMarketShareScope\(metricsQuery\.data\)/)
    expect(code).not.toMatch(/COG rows in contract categories`/)
    expect(code).not.toMatch(/category spend`/)
  })
})
