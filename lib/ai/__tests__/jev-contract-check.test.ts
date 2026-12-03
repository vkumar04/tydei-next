import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  BASE_CRITERIA_CHARS_PER_QUESTION,
  CRITERIA_CHAR_POOL,
  MAX_CHOICE_CANDIDATES,
  MAX_CRITERIA_CHARS_PER_QUESTION,
  MAX_QUOTED_LINE_CHARS,
  MAX_STATE_CHARS,
  capCandidates,
  checkContractExtractWithJev,
  compareContractSelection,
  findDates,
  findIds,
  findMoney,
  findOrgNames,
  criteriaChars,
  isTableRow,
  poolCriteriaBudgets,
  selectContractFieldsWithJev,
  type JevContractSelection,
} from "@/lib/ai/jev-contract-check"
import { fakeContract } from "@/tests/support/ai-route-helpers"

const pick = <T>(value: T, confidence = 0.95, text = String(value), line = `Line with ${text}`) => ({ value, text, line, confidence })

const agreeing: JevContractSelection = {
  vendor: pick("Orthomedix"),
  contractNumber: pick("OMX-2026-0417"),
  contractType: { value: "tie_in", confidence: 0.9 },
  effectiveDate: pick("2026-01-01"),
  expirationDate: pick("2028-12-31"),
  totalValue: pick(1_250_000, 0.95, "$1,250,000"),
  capitalCost: pick(785_195, 0.95, "$785,195"),
}

describe("candidate finders", () => {
  it("finds dates in prose, numeric, and ISO forms", () => {
    const got = findDates(["Effective Date: January 1, 2026", "made the 1st day of July, 2026", "Term: 03/15/2026", "Expires: 2030-04-30"]).map((d) => d.value)
    expect(got).toEqual(["2026-01-01", "2026-07-01", "2026-03-15", "2030-04-30"])
  })

  it("scales million and thousand suffixes", () => {
    const got = findMoney(["value of $3.2 million", "cost $785,195", "fee $12k"]).map((m) => m.value)
    expect(got).toEqual([3_200_000, 785_195, 12_000])
  })

  it("keeps only hyphenated identifiers that contain a digit", () => {
    expect(findIds(["Agreement No. ZB-FR-8812 between X-Y", "Ref. IS-TI-2026-09"]).map((i) => i.value)).toEqual(["ZB-FR-8812", "IS-TI-2026-09"])
  })
})

describe("isTableRow", () => {
  it("reads a price-list line that starts with a catalog number as a table row", () => {
    for (const line of [
      "CH-10042   Exam Glove Nitrile, Size M   BX   $9.42",
      "CH-10042   Exam Glove Nitrile, Size M   $9.42   BX",
      "CH-10042   Exam Glove Nitrile, Size M   BX   9.42",
      "Item # ZB-10007   Total Knee System Sz 7   EA   $907.00",
      "Item No: AR-1927BF Suture Anchor 5.5mm 412.00 / EA",
      "7210-0042 Shaver blade 4.0 $118.50",
    ]) {
      expect(`${line} => ${isTableRow(line)}`).toBe(`${line} => true`)
    }
  })

  it("does not read hyphenated prose as a table row", () => {
    for (const line of [
      "Down-payment due at signing: $184,000",
      "Year-end rebate paid by check: $10,000",
      "Non-refundable deposit of $25,000.00",
      "Tie-in commitment over the term $2,400,000",
      "Agreement No. ZB-FR-8812    Total Contract Value: $1,200,000",
    ]) {
      expect(`${line} => ${isTableRow(line)}`).toBe(`${line} => false`)
    }
  })

  it("does not read a headline that starts with the contract number as a table row", () => {
    for (const line of [
      "ZB-FR-8812 Total Contract Value: $1,200,000",
      "OMX-2026-0417   Purchase Price: $785,195.00",
      "CAH-PA-2026-311 Aggregate commitment over the term: $2,400,000",
      "Q4-2026 rebate: $10,000",
    ]) {
      expect(`${line} => ${isTableRow(line)}`).toBe(`${line} => false`)
    }
  })

  it("still reads a row whose description holds a colon after a number as a table row", () => {
    expect(isTableRow("AR-1927BF Anchor 5.5mm: box of 10 $412.00")).toBe(true)
  })
})

describe("poolCriteriaBudgets", () => {
  const need = (chars: number, questions = 1) => ({ chars, questions })

  it("gives every question its own need when the document is short", () => {
    const budgets = poolCriteriaBudgets({ vendor: need(900), contractNumber: need(120), dates: need(300, 2), totalValue: need(0), capitalCost: need(0) })
    expect(budgets).toEqual({ vendor: 900, contractNumber: 120, dates: 300, totalValue: 0, capitalCost: 0 })
  })

  it("moves the share the dates and identifiers leave unused to the vendor question", () => {
    const budgets = poolCriteriaBudgets({
      vendor: need(90_000),
      contractNumber: need(2_000),
      dates: need(3_000, 2),
      totalValue: need(4_000),
      capitalCost: need(4_000),
    })
    expect(budgets.dates).toBe(3_000)
    expect(budgets.contractNumber).toBe(2_000)
    expect(budgets.vendor).toBeGreaterThan(1.5 * BASE_CRITERIA_CHARS_PER_QUESTION)
    expect(budgets.vendor).toBe(MAX_CRITERIA_CHARS_PER_QUESTION)
  })

  it("splits what is left evenly between the questions that overflow, and never below the even share", () => {
    const budgets = poolCriteriaBudgets({
      vendor: need(90_000),
      contractNumber: need(90_000),
      dates: need(1_000, 2),
      totalValue: need(90_000),
      capitalCost: need(90_000),
    })
    const share = Math.floor((CRITERIA_CHAR_POOL - 2_000) / 4)
    expect(share).toBeLessThan(MAX_CRITERIA_CHARS_PER_QUESTION)
    expect(budgets.vendor).toBe(share)
    expect(budgets.contractNumber).toBe(share)
    expect(budgets.totalValue).toBe(share)
    expect(budgets.capitalCost).toBe(share)
    expect(share).toBeGreaterThan(BASE_CRITERIA_CHARS_PER_QUESTION)
  })

  it("keeps the even share when every question overflows", () => {
    const budgets = poolCriteriaBudgets({ vendor: need(1e6), contractNumber: need(1e6), dates: need(1e6, 2), totalValue: need(1e6), capitalCost: need(1e6) })
    for (const b of Object.values(budgets)) expect(b).toBe(BASE_CRITERIA_CHARS_PER_QUESTION)
  })

  it("never spends more than the pool or more than one question may hold", () => {
    const shapes: [number, number, number, number, number][] = [
      [90_000, 2_000, 3_000, 4_000, 4_000],
      [90_000, 90_000, 500, 90_000, 90_000],
      [20_000, 30_000, 40_000, 50_000, 60_000],
      [0, 0, 0, 0, 0],
      [1e6, 1e6, 1e6, 1e6, 1e6],
    ]
    for (const [vendor, contractNumber, dates, totalValue, capitalCost] of shapes) {
      const budgets = poolCriteriaBudgets({
        vendor: need(vendor),
        contractNumber: need(contractNumber),
        dates: need(dates, 2),
        totalValue: need(totalValue),
        capitalCost: need(capitalCost),
      })
      const spent = budgets.vendor + budgets.contractNumber + 2 * budgets.dates + budgets.totalValue + budgets.capitalCost
      expect(spent).toBeLessThanOrEqual(CRITERIA_CHAR_POOL)
      for (const b of Object.values(budgets)) expect(b).toBeLessThanOrEqual(MAX_CRITERIA_CHARS_PER_QUESTION)
    }
  })

  it("leaves margin under the 32k-token question cap, even for text that tokenizes densely", () => {
    const fullQuestionChars = MAX_STATE_CHARS + MAX_CRITERIA_CHARS_PER_QUESTION + 1_500
    expect(Math.ceil(fullQuestionChars / 3)).toBeLessThanOrEqual(32_000 * 0.9)
    expect(Math.ceil(fullQuestionChars / 2.5)).toBeLessThanOrEqual(32_000)
    expect(MAX_CRITERIA_CHARS_PER_QUESTION).toBeGreaterThan(BASE_CRITERIA_CHARS_PER_QUESTION)
    expect(Math.ceil((MAX_STATE_CHARS + CRITERIA_CHAR_POOL) / 4)).toBeLessThan(64_000)
  })
})

describe("compareContractSelection", () => {
  it("returns nothing when the extraction agrees with the document", () => {
    expect(compareContractSelection(fakeContract({ vendorName: "Orthomedix Surgical" }), agreeing)).toEqual([])
  })

  it("flags a different date, a blank contract number, and a different type", () => {
    const extracted = fakeContract({ effectiveDate: "2026-03-01", contractNumber: undefined, contractType: "usage" })
    const warnings = compareContractSelection(extracted, agreeing)
    expect(warnings.map((w) => w.path[0])).toEqual(["contractNumber", "contractType", "effectiveDate"])
    expect(warnings[0]!.message).toContain('"OMX-2026-0417"')
    expect(warnings[2]!.message).toContain("2026-01-01")
    expect(warnings.every((w) => w.severity === "warning")).toBe(true)
  })

  it("flags an end date the document does not state as a possible evergreen term", () => {
    const warnings = compareContractSelection(fakeContract(), { ...agreeing, expirationDate: { value: null, confidence: 0.9 } })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.message).toMatch(/evergreen/)
  })

  it("ignores low-confidence disagreements and a sub-$0.50 money difference", () => {
    const extracted = fakeContract({ effectiveDate: "2026-03-01", totalValue: 1_250_000.25 })
    const warnings = compareContractSelection(extracted, { ...agreeing, effectiveDate: pick("2026-01-01", 0.4) })
    expect(warnings).toEqual([])
  })

  it("does not raise a confident warning on a field whose candidates were capped", () => {
    const extracted = fakeContract({ effectiveDate: "2026-03-01" })
    const cappedSel = { ...agreeing, dropped: { dates: 40 }, expirationDate: { value: null, confidence: 0.9 } }
    expect(compareContractSelection(extracted, { ...cappedSel, effectiveDate: pick("2026-01-01", 0.9) })).toEqual([])
    const strong = compareContractSelection(extracted, { ...cappedSel, effectiveDate: pick("2026-01-01", 0.99) })
    expect(strong).toEqual([expect.objectContaining({ path: ["effectiveDate"], severity: "info" })])
  })
})

describe("checkContractExtractWithJev", () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "info").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("does nothing without TYPESAFE_API_KEY", async () => {
    expect(await checkContractExtractWithJev({ extracted: fakeContract(), text: "x", logPrefix: "[t]" })).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("asks Jev to pick each field from candidates found in the text and reports disagreements", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    const text = ["Vendor: Orthomedix Surgical", "Contract Number: OMX-2026-0417", "Effective Date: March 1, 2026", "Expiration Date: December 31, 2028"].join("\n")
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { questions: Record<string, { criteria: Record<string, string> }> }
      const find = (q: string, needle: string) => Object.entries(body.questions[q]!.criteria).find(([, d]) => d.startsWith(`"${needle}"`))![0]
      return Response.json({
        answers: {
          vendor: { choice: find("vendor", "Orthomedix Surgical"), confidence: 0.9 },
          contractNumber: { choice: find("contractNumber", "OMX-2026-0417"), confidence: 0.95 },
          contractType: { choice: "tie_in", confidence: 0.8 },
          effectiveDate: { choice: find("effectiveDate", "March 1, 2026"), confidence: 0.92 },
          expirationDate: { choice: find("expirationDate", "December 31, 2028"), confidence: 0.92 },
          totalValue: { choice: "none", confidence: 0.6 },
          capitalCost: { choice: "none", confidence: 0.6 },
        },
      })
    })
    const warnings = await checkContractExtractWithJev({ extracted: fakeContract(), text, logPrefix: "[t]" })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ path: ["effectiveDate"] })
    expect(warnings[0]!.message).toContain("2026-03-01")
    expect(warnings[0]!.message).toContain("Effective Date: March 1, 2026")
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get("authorization")).toBe("Bearer k")
  })

  type Body = { model: string; state: { document: string }; questions: Record<string, { criteria: Record<string, string> }> }

  async function capture(text: string) {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    let body: Body | undefined
    fetchMock.mockImplementation(async (_url, init) => {
      body = JSON.parse(String(init?.body)) as Body
      return Response.json({ answers: {}, usage: { input_tokens: 12_345 } })
    })
    await checkContractExtractWithJev({ extracted: fakeContract(), text, logPrefix: "[t]" })
    return body!
  }

  const has = (body: Body, q: string, needle: string) =>
    Object.values(body.questions[q]!.criteria).some((d) => d.startsWith(`"${needle}`))
  const idOf = (body: Body, q: string, needle: string) =>
    Object.entries(body.questions[q]!.criteria).find(([, d]) => d.startsWith(`"${needle}`))![0]
  const plainRows = (n: number) =>
    Array.from({ length: n }, (_, i) => `CH-${10000 + i}   Exam Glove Nitrile, Size ${i}   BX   $${(9 + i / 100).toFixed(2)}`)
  const agreementLines = [
    "Price Agreement Number: CAH-PA-2026-311 between Cardinal Health, Inc. and the Facility",
    "Prices effective January 1, 2027 through December 31, 2027.",
    "Total committed value over the term: $2,400,000",
    "Purchase Price of the equipment: $1,840,000",
  ]

  it("keeps every choice under the 255-criteria limit on a long price list and keeps the relevant candidates", async () => {
    const body = await capture([...plainRows(400), ...agreementLines].join("\n"))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    for (const q of Object.values(body.questions)) {
      expect(Object.keys(q.criteria).length).toBeLessThanOrEqual(MAX_CHOICE_CANDIDATES + 1)
    }
    expect(has(body, "contractNumber", "CAH-PA-2026-311")).toBe(true)
    expect(has(body, "vendor", "Cardinal Health")).toBe(true)
    expect(has(body, "totalValue", "$2,400,000")).toBe(true)
    expect(has(body, "effectiveDate", "January 1, 2027")).toBe(true)
  })

  it("keeps the true values when more rows than the cap carry a field keyword", async () => {
    const keywordRows = Array.from(
      { length: 300 },
      (_, i) => `Item # ZB-${10000 + i}   Total Knee System Sz ${i}, Medline Industries, Inc. equipment   EA   $${(900 + i).toFixed(2)}`,
    )
    const body = await capture([...keywordRows, ...agreementLines].join("\n"))
    expect(has(body, "contractNumber", "CAH-PA-2026-311")).toBe(true)
    expect(has(body, "vendor", "Cardinal Health")).toBe(true)
    expect(has(body, "totalValue", "$2,400,000")).toBe(true)
    expect(has(body, "capitalCost", "$1,840,000")).toBe(true)
    expect(console.info).toHaveBeenCalledWith(
      "[t] Jev cross-check candidates dropped to fit the request:",
      expect.objectContaining({ contractNumber: expect.any(Number), totalValue: expect.any(Number) }),
      { inputTokens: 12_345, requestChars: expect.any(Number) },
    )
  })

  it("keeps values on lines with no field keyword ahead of table rows", async () => {
    const body = await capture(
      [...plainRows(400), "ACME SURGICAL SUPPLY", "ACM-2026-77", "Minimum annual purchases of $2,400,000", "Dated 01/05/2027"].join("\n"),
    )
    expect(has(body, "vendor", "ACME SURGICAL SUPPLY")).toBe(true)
    expect(has(body, "contractNumber", "ACM-2026-77")).toBe(true)
    expect(has(body, "totalValue", "$2,400,000")).toBe(true)
    expect(has(body, "effectiveDate", "01/05/2027")).toBe(true)
  })

  it("keeps the head and the tail of the document when one tier overflows", () => {
    const ids = findIds(Array.from({ length: 300 }, (_, i) => `Reference R-${1000 + i} applies`))
    const { kept, dropped } = capCandidates(ids, /reference/i)
    expect(kept).toHaveLength(MAX_CHOICE_CANDIDATES)
    expect(dropped).toBe(300 - MAX_CHOICE_CANDIDATES)
    expect(kept[0]!.value).toBe("R-1000")
    expect(kept.at(-1)!.value).toBe("R-1299")
  })

  it("gives total value and capital cost their own candidate lists", async () => {
    const rows = Array.from({ length: 300 }, (_, i) =>
      i < 150
        ? `ZB-${10000 + i}   Total Knee Femoral Sz ${i}   EA   $${(900 + i).toFixed(2)}`
        : `GE-${10000 + i}   Equipment cart model ${i}   EA   $${(400 + i).toFixed(2)}`,
    )
    const body = await capture([...rows, ...agreementLines].join("\n"))
    const total = Object.values(body.questions.totalValue!.criteria)
    const capital = Object.values(body.questions.capitalCost!.criteria)
    expect(total.filter((d) => d.includes("Total Knee")).length).toBeGreaterThan(capital.filter((d) => d.includes("Total Knee")).length)
    expect(capital.filter((d) => d.includes("Equipment cart")).length).toBeGreaterThan(total.filter((d) => d.includes("Equipment cart")).length)
    expect(has(body, "totalValue", "$2,400,000")).toBe(true)
    expect(has(body, "capitalCost", "$1,840,000")).toBe(true)
  })

  it("resolves a pick among capped candidates and marks the field as capped", async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Body
      return Response.json({
        answers: { contractNumber: { choice: idOf(body, "contractNumber", "CAH-PA-2026-311"), confidence: 0.99 } },
      })
    })
    const selection = await selectContractFieldsWithJev([...plainRows(400), ...agreementLines].join("\n"), "k")
    expect(selection.contractNumber).toMatchObject({ value: "CAH-PA-2026-311", confidence: 0.99 })
    expect(selection.dropped?.contractNumber).toBeGreaterThan(0)
  })

  it("bounds each criterion and the whole request inside Jev's 64k request and 32k question limits", async () => {
    const para = (i: number) =>
      `Section ${i}. The Supplier${i} Entity${i} shall deliver Product${i} for $${1000 + i}.00 on 01/${String((i % 28) + 1).padStart(2, "0")}/2027 ref QX-${1000 + i} and ` +
      "the parties further agree that all obligations survive termination and bind successors and assigns ".repeat(3)
    const body = await capture(Array.from({ length: 200 }, (_, i) => para(i)).join("\n"))
    const worstTokens = (chars: number) => Math.ceil(chars / 3)
    expect(body.state.document.length).toBeLessThanOrEqual(MAX_STATE_CHARS)
    expect(worstTokens(JSON.stringify(body).length)).toBeLessThan(64_000)
    const largestQuestion = Math.max(...Object.values(body.questions).map((q) => JSON.stringify(q).length))
    expect(largestQuestion).toBeLessThanOrEqual(MAX_CRITERIA_CHARS_PER_QUESTION + 1_000)
    expect(worstTokens(body.state.document.length + largestQuestion)).toBeLessThan(32_000)
    for (const q of Object.values(body.questions)) {
      for (const d of Object.values(q.criteria)) expect(d.length).toBeLessThanOrEqual(2 * MAX_QUOTED_LINE_CHARS + 30)
    }
  })

  it.each([
    ["a unit column", (i: number) => `CH-${10000 + i}   Exam Glove Nitrile, Size ${i}   $${(9 + i / 100).toFixed(2)}   BX`],
    ["no dollar sign", (i: number) => `CH-${10000 + i}   Exam Glove Nitrile, Size ${i}   BX   ${(9 + i / 100).toFixed(2)}`],
  ])("offers a headline among 400 table rows with %s", async (_label, row) => {
    const rows = Array.from({ length: 400 }, (_, i) => row(i))
    rows.splice(200, 0, "Agreement No. ZB-FR-8812    Total Contract Value: $1,200,000")
    const body = await capture(rows.join("\n"))
    expect(has(body, "contractNumber", "ZB-FR-8812")).toBe(true)
    expect(has(body, "totalValue", "$1,200,000")).toBe(true)
  })

  it("quotes short lines whole, so a short document sends the same criteria as before the cap", async () => {
    const line = "Agreement No. ZB-FR-8812 between Zimmer Biomet and the Facility, effective 03/15/2026"
    const body = await capture(line)
    expect(Object.values(body.questions.contractNumber!.criteria)[0]).toBe(`"ZB-FR-8812" in the line: "${line}"`)
    expect(body.model).toBe("jev-1.14.0")
  })

  it("windows a long line around the match", async () => {
    const long = `${"x ".repeat(100)}Agreement No. ZB-FR-8812${" y".repeat(100)}`
    const body = await capture(long)
    const d = Object.values(body.questions.contractNumber!.criteria)[0]!
    expect(d.startsWith('"ZB-FR-8812" in the line: "…')).toBe(true)
    expect(d.length).toBeLessThan(long.length)
  })

  it("lets the vendor question keep more names than its even share when the dates are few", async () => {
    const names = Array.from(
      { length: 600 },
      (_, i) => `Schedule ${i}: Supplier Northwind${i} Medical Holdings, Inc. and Affiliate Meridian${i} Surgical Partners, LLC`,
    )
    const lines = [...names.slice(0, 300), ...agreementLines, ...names.slice(300)]
    const orgs = findOrgNames(lines.join("\n").slice(0, MAX_STATE_CHARS).split("\n"))
    expect(criteriaChars(orgs)).toBeGreaterThan(MAX_CRITERIA_CHARS_PER_QUESTION)
    const evenShare = capCandidates(orgs, /inc|llc/i).kept.length
    const body = await capture(lines.join("\n"))
    const sent = Object.keys(body.questions.vendor!.criteria).length - 1
    expect(sent).toBeGreaterThan(evenShare)
    expect(sent).toBeLessThanOrEqual(MAX_CHOICE_CANDIDATES)
    expect(JSON.stringify(body.questions.vendor).length).toBeLessThanOrEqual(MAX_CRITERIA_CHARS_PER_QUESTION + 1_000)
    expect(JSON.stringify(body.questions.vendor).length).toBeGreaterThan(BASE_CRITERIA_CHARS_PER_QUESTION)
    expect(Math.ceil((body.state.document.length + JSON.stringify(body.questions.vendor).length) / 3)).toBeLessThan(32_000)
    expect(Math.ceil(JSON.stringify(body).length / 3)).toBeLessThan(64_000)
    expect(Object.keys(body.questions.effectiveDate!.criteria).length - 1).toBe(2)
  })

  it("counts a criterion at the size it has in the request body", () => {
    const ids = findIds(['Ref. "IS-TI-2026-09" per the "Master" agreement'])
    const criteria = { [ids[0]!.id]: `"IS-TI-2026-09" in the line: "${ids[0]!.line}"` }
    expect(criteriaChars(ids)).toBe(JSON.stringify(criteria).length - 2 + 1)
  })

  it("leaves short candidate lists untouched", () => {
    const ids = findIds(["Ref. IS-TI-2026-09", "Item AB-1"])
    expect(capCandidates(ids, /ref/i)).toEqual({ kept: ids, dropped: 0 })
  })

  it("logs a rejected request without its body and tells the reviewer the second check did not run", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchMock.mockResolvedValue(new Response('{"detail":"too long near SECRET-CONTRACT-TEXT"}', { status: 422 }))
    const warnings = await checkContractExtractWithJev({ extracted: fakeContract(), text: "Vendor: X Corp\nRef AB-12", logPrefix: "[t]" })
    expect(warnings).toEqual([
      expect.objectContaining({ severity: "info", message: expect.stringMatching(/^Second check could not run:/) }),
    ])
    expect(console.error).toHaveBeenCalledWith(
      "[t] Jev cross-check rejected: HTTP 422",
      expect.objectContaining({ candidateCounts: expect.objectContaining({ contractNumber: 1 }), stateChars: 24 }),
    )
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls) + JSON.stringify(vi.mocked(console.warn).mock.calls)
    expect(logged).not.toContain("SECRET-CONTRACT-TEXT")
  })

  it("treats a 429 as transient and returns no warnings", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    fetchMock.mockResolvedValue(new Response("slow down", { status: 429 }))
    expect(await checkContractExtractWithJev({ extracted: fakeContract(), text: "Vendor: X", logPrefix: "[t]" })).toEqual([])
    expect(console.warn).toHaveBeenCalled()
  })

  it("swallows API failures and returns no warnings", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "k")
    fetchMock.mockResolvedValue(new Response("down", { status: 503 }))
    expect(await checkContractExtractWithJev({ extracted: fakeContract(), text: "Vendor: X", logPrefix: "[t]" })).toEqual([])
    expect(console.warn).toHaveBeenCalled()
  })
})
