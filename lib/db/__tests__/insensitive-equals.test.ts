import { describe, expect, it } from "vitest"
import { PrismaClient } from "@/lib/generated/prisma/client"
import type {
  SqlDriverAdapter,
  SqlDriverAdapterFactory,
  SqlQuery,
} from "@prisma/driver-adapter-utils"
import {
  escapeLike,
  escapedContains,
  escapedEndsWith,
  escapedStartsWith,
  insensitiveContains,
  insensitiveEndsWith,
  insensitiveEquals,
  insensitiveStartsWith,
} from "@/lib/db/insensitive-equals"

function recordingClient(): { client: PrismaClient; seen: SqlQuery[] } {
  const seen: SqlQuery[] = []
  const connection: SqlDriverAdapter = {
    provider: "postgres",
    adapterName: "recording",
    async queryRaw(query) {
      seen.push(query)
      return { columnNames: [], columnTypes: [], rows: [] }
    },
    async executeRaw(query) {
      seen.push(query)
      return 0
    },
    async executeScript() {},
    async startTransaction() {
      throw new Error("transactions are not supported by the recording adapter")
    },
    async dispose() {},
  }
  const factory: SqlDriverAdapterFactory = {
    provider: "postgres",
    adapterName: "recording",
    async connect() {
      return connection
    },
  }
  return { client: new PrismaClient({ adapter: factory }), seen }
}

describe("escapeLike", () => {
  it("escapes backslash, underscore and percent with a backslash", () => {
    expect(escapeLike("a_b%c\\d")).toBe("a\\_b\\%c\\\\d")
  })

  it("leaves ordinary text untouched", () => {
    expect(escapeLike("Stryker Orthopaedics")).toBe("Stryker Orthopaedics")
  })
})

describe("insensitiveEquals / insensitiveContains", () => {
  it("returns a Prisma insensitive equals filter with an escaped value", () => {
    expect(insensitiveEquals("ACME_1%")).toEqual({
      equals: "ACME\\_1\\%",
      mode: "insensitive",
    })
  })

  it("returns a Prisma insensitive contains filter with an escaped value", () => {
    expect(insensitiveContains("50%")).toEqual({
      contains: "50\\%",
      mode: "insensitive",
    })
  })
})

describe("starts/ends-with and case-sensitive helpers", () => {
  it("escape the value for every pattern operator", () => {
    expect(insensitiveStartsWith("a_")).toEqual({ startsWith: "a\\_", mode: "insensitive" })
    expect(insensitiveEndsWith("%z")).toEqual({ endsWith: "\\%z", mode: "insensitive" })
    expect(escapedContains("50%")).toEqual({ contains: "50\\%" })
    expect(escapedStartsWith("[auto-accrual]")).toEqual({ startsWith: "[auto-accrual]" })
    expect(escapedEndsWith("x_y")).toEqual({ endsWith: "x\\_y" })
  })

  it("binds the escaped value for a case-sensitive startsWith", async () => {
    const { client, seen } = recordingClient()
    await client.vendor.findFirst({ where: { name: escapedStartsWith("a_b") } })
    expect(seen[0]?.sql).toMatch(/"name"::text LIKE \(\$1 \|\| '%'\)/)
    expect(seen[0]?.args[0]).toBe("a\\_b")
  })
})

describe("Prisma SQL for insensitive filters", () => {
  it("renders a raw insensitive equals as an unescaped ILIKE, which is why the helper exists", async () => {
    const { client, seen } = recordingClient()
    await client.vendor.findFirst({
      where: { name: { equals: "a_b", mode: "insensitive" } },
    })
    expect(seen[0]?.sql).toMatch(/"name" ILIKE \$1/)
    expect(seen[0]?.args[0]).toBe("a_b")
  })

  it("binds the escaped value so _ % and \\ match literally", async () => {
    const { client, seen } = recordingClient()
    await client.vendor.findFirst({
      where: { name: insensitiveEquals("a_b%c\\d") },
    })
    expect(seen[0]?.sql).toMatch(/"name" ILIKE \$1/)
    expect(seen[0]?.sql).not.toMatch(/ESCAPE/)
    expect(seen[0]?.args[0]).toBe("a\\_b\\%c\\\\d")
  })

  it("binds the escaped value inside the contains pattern", async () => {
    const { client, seen } = recordingClient()
    await client.vendor.findFirst({
      where: { name: insensitiveContains("50%") },
    })
    expect(seen[0]?.sql).toMatch(/"name" ILIKE \('%' \|\| \$1 \|\| '%'\)/)
    expect(seen[0]?.args[0]).toBe("50\\%")
  })
})
