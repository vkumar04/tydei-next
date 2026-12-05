import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import {
  COMMON_PAYOR_NAMES,
  PAYOR_CONTRACT_PAGE_SIZE,
  filterPayorNames,
  payorContractPageInfo,
  payorNameFreeTextOption,
  payorNameOptions,
  payorOptionsHeading,
} from "@/components/admin/payor-contract-table"
import { countDistinctPayors } from "@/lib/case-costing/payor-name"

const SRC = path.resolve(
  __dirname,
  "../../../components/admin/payor-contract-table.tsx",
)
const src = readFileSync(SRC, "utf8")
const code = src
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:])\/\/.*$/gm, "$1")

function facilityField(): string {
  const match = src.match(
    /<Label htmlFor="facility">[\s\S]*?<\/Select>/,
  )
  expect(match, "the create dialog must still have a Facility picker").not.toBe(
    null,
  )
  return match![0]
}

describe("payor-contract facility picker — never paginated", () => {
  it("reads the unpaginated options action, not the paginated list action", () => {
    expect(code).toMatch(/adminGetFacilityOptions\(\)/)
    expect(code).not.toMatch(/adminGetFacilities\b/)
  })

  it("keys that read off the shared facilityOptions factory key", () => {
    expect(code).toMatch(/queryKeys\.admin\.facilityOptions\(\)/)
    expect(code).not.toMatch(/queryKeys\.admin\.facilities\(/)
  })

  it("renders every returned facility — no client-side slice", () => {
    const field = facilityField()
    expect(field).toMatch(/facilities\.map\(/)
    expect(field).not.toMatch(/\.slice\(/)
  })
})

function payorField(): string {
  const match = src.match(
    /<Label htmlFor="payorName">[\s\S]*?<\/Popover>/,
  )
  expect(match, "the create dialog must still have a Payor picker").not.toBe(
    null,
  )
  return match![0]
}

describe("payor-contract payor picker — the hard-coded list is a seed, not the set", () => {
  it("no longer renders a fixed <SelectItem> list of payors", () => {
    const field = payorField()
    expect(field).not.toMatch(/<SelectItem/)
    expect(field).toMatch(/payorMatches\.map\(/)
  })

  it("is a searchable combobox that accepts a name nobody listed", () => {
    const field = payorField()
    expect(field).toMatch(/<CommandInput/)
    expect(field).toMatch(/payorFreeText/)
    expect(field).toMatch(/shouldFilter=\{false\}/)
  })

  it("feeds the options from every stored payor name, not a loaded page", () => {
    expect(code).toMatch(/stats\?\.payorNames/)
    expect(code).toMatch(/payorNameOptions\(payorNameRows\)/)
    expect(code).not.toMatch(/payorNameOptions\(contracts\)/)
  })
})

describe("payor-contract stat cards — whole-set numbers from the server", () => {
  it("reads every card from the server stats action", () => {
    expect(code).toMatch(/getPayorContractStats\(\)/)
    expect(code).toMatch(/queryKeys\.admin\.payorContractStats\(\)/)
    expect(src).toMatch(/\{stat\(stats\?\.total\)\}/)
    expect(src).toMatch(/\{stat\(stats\?\.active\)\}/)
    expect(src).toMatch(/\{stat\(stats\?\.cptRateCount\)\}/)
    expect(src).toMatch(/\{stat\(stats\?\.payorCount\)\}/)
  })

  it("never derives a stat from the rows on screen or the stored status string", () => {
    expect(code).not.toMatch(/contracts\.filter\(\(c\) => c\.status === "active"\)/)
    expect(code).not.toMatch(/getPayorContracts\(\{ status: "active"/)
    expect(code).not.toMatch(/countDistinctPayors\(contracts\)/)
    expect(code).not.toMatch(/(?:contract|selectedContract)\.cptRates\b/)
  })

  it("one bare invalidation refreshes the list, the stats and the detail", () => {
    const helper = src.match(
      /const invalidatePayorContracts = \(\) => \{[\s\S]*?\n  \}/,
    )
    expect(helper).not.toBe(null)
    expect(helper![0]).toMatch(/queryKeys\.admin\.payorContracts\(\)/)
  })

  it("pages on the server instead of loading a 200-row scan", () => {
    expect(code).toMatch(/getPayorContracts\(\{\s*page,\s*pageSize: PAYOR_CONTRACT_PAGE_SIZE/)
    expect(code).not.toMatch(/PAYOR_CONTRACT_SCAN_LIMIT/)
    expect(code).not.toMatch(/scanTruncated/)
    expect(src).toMatch(/contracts\.map\(\(contract\)/)
    expect(src).toMatch(/Showing \{pageInfo\.from\}/)
  })

  it("loads a contract's rates only when its dialog opens", () => {
    expect(code).toMatch(/getPayorContractDetail\(selectedId\)/)
    expect(code).toMatch(/enabled: showRatesDialog && selectedId !== ""/)
  })

  it("toasts the server's error message instead of failing silently", () => {
    expect(code).toMatch(/unwrapResult\(await createPayorContract\(input\)\)/)
    expect(code).toMatch(/unwrapResult\(await deletePayorContract\(id\)\)/)
    expect(code).toMatch(/toast\.error\(`Could not create payor contract: \$\{clientErrorMessage\(err, "unexpected error"\)\}`\)/)
    expect(code).toMatch(/toast\.error\(`Could not delete payor contract: \$\{clientErrorMessage\(err, "unexpected error"\)\}`\)/)
  })
})

const PROD_ROWS = [
  {
    payorName:
      "Anthem Health Plans, Inc. dba Anthem Blue Cross and Blue Shield",
    facilityName: "Lighthouse Surgical Center",
    contractNumber: "ASC-2024-001",
    status: "active",
    cptRates: Array.from({ length: 252 }, () => ({ cptCode: "29881", rate: 1 })),
  },
  {
    payorName:
      "Anthem Health Plans, Inc., dba Anthem Blue Cross and Blue Shield",
    facilityName: "Lighthouse Community Hospital",
    contractNumber: "ASC-2024-002",
    status: "active",
    cptRates: Array.from({ length: 84 }, () => ({ cptCode: "29826", rate: 1 })),
  },
]

describe("countDistinctPayors", () => {
  it("counts the two prod spellings of Anthem as ONE payor", () => {
    expect(countDistinctPayors(PROD_ROWS)).toBe(1)
  })

  it("folds case and surrounding whitespace so one payor counts once", () => {
    expect(
      countDistinctPayors([
        { payorName: "Aetna" },
        { payorName: "aetna " },
        { payorName: " AETNA" },
        { payorName: "Cigna" },
      ]),
    ).toBe(2)
  })
})

const SEED_PAYOR_NAMES = [
  "Blue Cross Blue Shield",
  "Aetna Medicare Advantage",
  "UnitedHealthcare",
]

describe("payorNameOptions", () => {
  it("offers the payors that actually exist — the constant alone does not", () => {
    for (const row of PROD_ROWS) {
      expect(
        COMMON_PAYOR_NAMES as readonly string[],
        "prod's payor names were never in the hard-coded list",
      ).not.toContain(row.payorName)
      expect(payorNameOptions([row])).toContain(row.payorName)
    }
    const seedRows = SEED_PAYOR_NAMES.map((payorName) => ({ payorName }))
    const seedOptions = payorNameOptions(seedRows)
    for (const name of SEED_PAYOR_NAMES) expect(seedOptions).toContain(name)
    expect(
      SEED_PAYOR_NAMES.filter((n) =>
        (COMMON_PAYOR_NAMES as readonly string[]).includes(n),
      ),
    ).toEqual(["Blue Cross Blue Shield"])
  })

  it("keeps the seed suggestions alongside the stored ones", () => {
    const options = payorNameOptions(PROD_ROWS)
    for (const name of COMMON_PAYOR_NAMES) expect(options).toContain(name)
    expect(options).toHaveLength(COMMON_PAYOR_NAMES.length + 1)
  })

  it("offers one suggestion for punctuation-only variants", () => {
    const options = payorNameOptions(PROD_ROWS, [])
    expect(options).toEqual([PROD_ROWS[0].payorName])
  })

  it("dedupes on the SAME key as the Payors Covered card", () => {
    const rows = [
      { payorName: "Aetna" },
      { payorName: "aetna " },
      { payorName: " AETNA" },
    ]
    const options = payorNameOptions(rows, [])
    expect(options).toEqual(["Aetna"])
    expect(options).toHaveLength(countDistinctPayors(rows))
  })

  it("lets the stored spelling win when it collides with a seed", () => {
    const options = payorNameOptions([{ payorName: "  cigna " }])
    expect(options).toContain("cigna")
    expect(options).not.toContain("Cigna")
  })

  it("offers a seed near-miss ALONGSIDE the stored name, adjacent to it", () => {
    const options = payorNameOptions([{ payorName: "UnitedHealthcare" }])
    expect(options).toContain("UnitedHealthcare")
    expect(options).toContain("United Healthcare")
    expect(
      Math.abs(
        options.indexOf("UnitedHealthcare") -
          options.indexOf("United Healthcare"),
      ),
    ).toBe(1)
    expect(
      countDistinctPayors([
        { payorName: "UnitedHealthcare" },
        { payorName: "United Healthcare" },
      ]),
    ).toBe(2)
  })

  it("ignores blank payor names instead of offering an empty option", () => {
    expect(payorNameOptions([{ payorName: "   " }], [])).toEqual([])
  })

  it("sorts case-insensitively so the list is scannable", () => {
    const options = payorNameOptions(
      [{ payorName: "zeta health" }, { payorName: "Alpha Care" }],
      [],
    )
    expect(options).toEqual(["Alpha Care", "zeta health"])
  })
})

describe("filterPayorNames", () => {
  it("returns every option for a blank query", () => {
    const options = payorNameOptions(PROD_ROWS)
    expect(filterPayorNames(options, "")).toEqual(options)
    expect(filterPayorNames(options, "  ")).toEqual(options)
  })

  it("matches case-insensitively on any part of the name", () => {
    const options = payorNameOptions(PROD_ROWS)
    expect(filterPayorNames(options, "anthem health plans")).toHaveLength(1)
    expect(filterPayorNames(options, "CIGNA")).toEqual(["Cigna"])
  })
})

describe("payorOptionsHeading", () => {
  it("counts the rows rendered, not the unfiltered option list", () => {
    expect(payorOptionsHeading(1, 11)).toBe("1 of 11 known payors")
    expect(payorOptionsHeading(11, 11)).toBe("11 known payors")
    expect(payorOptionsHeading(1, 1)).toBe("1 known payor")
  })

  it("is what the component actually passes to the group", () => {
    expect(code).toMatch(
      /payorOptionsHeading\(\s*payorMatches\.length,\s*payorOptions\.length,?\s*\)/,
    )
  })
})

describe("payorNameFreeTextOption", () => {
  it("offers a name that is in neither the data nor the seed list", () => {
    const options = payorNameOptions(PROD_ROWS)
    expect(payorNameFreeTextOption(options, "  Tricare West ")).toBe(
      "Tricare West",
    )
  })

  it("stays quiet when the typed name already exists in any casing", () => {
    const options = payorNameOptions(PROD_ROWS)
    expect(payorNameFreeTextOption(options, "cigna")).toBeNull()
    expect(payorNameFreeTextOption(options, PROD_ROWS[0].payorName)).toBeNull()
    expect(payorNameFreeTextOption(options, PROD_ROWS[1].payorName)).toBeNull()
  })

  it("stays quiet on an empty or whitespace query", () => {
    expect(payorNameFreeTextOption(["Cigna"], "")).toBeNull()
    expect(payorNameFreeTextOption(["Cigna"], "   ")).toBeNull()
  })
})

describe("payorContractPageInfo", () => {
  it("reports a 1-based range over the server total", () => {
    expect(payorContractPageInfo(47, 1, 20)).toEqual({ pageCount: 3, from: 1, to: 20 })
    expect(payorContractPageInfo(47, 3, 7)).toEqual({ pageCount: 3, from: 41, to: 47 })
  })

  it("handles an empty set without claiming a first row", () => {
    expect(payorContractPageInfo(0, 1, 0)).toEqual({ pageCount: 1, from: 0, to: 0 })
  })

  it("uses the shared page size", () => {
    expect(payorContractPageInfo(PAYOR_CONTRACT_PAGE_SIZE + 1, 1, PAYOR_CONTRACT_PAGE_SIZE).pageCount).toBe(2)
  })
})
