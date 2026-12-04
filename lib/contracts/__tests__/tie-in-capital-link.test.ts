import { describe, it, expect, vi } from "vitest"
import { promises as fs } from "fs"
import path from "path"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  assertTieInCapitalLinkForFacility,
  resolveVendorTieInCapitalReference,
  TIE_IN_LINK_NOT_FOUND_MESSAGE,
  TIE_IN_LINK_OTHER_VENDOR_MESSAGE,
  TIE_IN_LINK_OWNER_MESSAGE,
  TIE_IN_LINK_SELF_MESSAGE,
  TIE_IN_LINK_WRONG_TYPE_MESSAGE,
  TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE,
  TIE_IN_REFERENCE_NOT_FOUND_MESSAGE,
  TieInLinkError,
  capitalChangeStrandsTieInLinks,
  lockContractRows,
  recheckTieInCapitalLinkInTransaction,
  tieInSiblingContractWhere,
  unlinkIncomingTieInLinks,
} from "@/lib/contracts/tie-in-capital-link"
import { tieInLinksUnlinkedNotice } from "@/lib/contracts/tie-in-link-notice"
import { UserFacingError } from "@/lib/action-result"

type Row = {
  id: string
  contractNumber: string | null
  facilityId: string | null
  vendorId: string
  vendorDivisionId: string | null
  contractType: string
  contractFacilities: { facilityId: string }[]
}

function matches(row: Row, where: unknown): boolean {
  if (where === null || typeof where !== "object") return true
  return Object.entries(where as Record<string, unknown>).every(([key, cond]) => {
    if (key === "AND") return (cond as unknown[]).every((w) => matches(row, w))
    if (key === "OR") return (cond as unknown[]).some((w) => matches(row, w))
    if (key === "contractFacilities") {
      const some = (cond as { some: { facilityId: string } }).some
      return row.contractFacilities.some((cf) => cf.facilityId === some.facilityId)
    }
    const value = (row as Record<string, unknown>)[key]
    if (cond !== null && typeof cond === "object") {
      const op = cond as { in?: unknown[]; equals?: string; mode?: string }
      if (op.in) return op.in.includes(value)
      if (op.equals !== undefined) {
        if (typeof value !== "string") return false
        return op.mode === "insensitive"
          ? value.toLowerCase() === op.equals.toLowerCase()
          : value === op.equals
      }
      return true
    }
    return value === cond
  })
}

const row = (over: Partial<Row> & Pick<Row, "id">): Row => ({
  contractNumber: null,
  facilityId: "fac-1",
  vendorId: "v-a",
  vendorDivisionId: null,
  contractType: "capital",
  contractFacilities: [],
  ...over,
})

const CONTRACTS: Row[] = [
  row({ id: "cap-a", contractNumber: "CAP-1" }),
  row({ id: "cap-a-shared", contractNumber: "CAP-SHARED", facilityId: "fac-9", contractFacilities: [{ facilityId: "fac-1" }] }),
  row({ id: "cap-other-fac", contractNumber: "CAP-2", facilityId: "fac-2" }),
  row({ id: "cap-b", contractNumber: "CAP-B", vendorId: "v-b" }),
  row({ id: "usage-a", contractNumber: "USE-1", contractType: "usage" }),
  row({ id: "tie-a", contractNumber: "TIE-1", contractType: "tie_in" }),
  row({ id: "cap-a-div2", contractNumber: "CAP-D2", vendorDivisionId: "div-2" }),
  row({ id: "cap-dup-1", contractNumber: "CAP-DUP" }),
  row({ id: "cap-dup-2", contractNumber: "CAP-DUP" }),
]

const db = {
  contract: {
    findFirst: async ({ where }: { where: unknown }) => {
      const hit = CONTRACTS.find((c) => matches(c, where))
      return hit ? { id: hit.id, vendorId: hit.vendorId, contractType: hit.contractType } : null
    },
    findMany: async ({ where }: { where: unknown }) =>
      CONTRACTS.filter((c) => matches(c, where)).map((c) => ({
        id: c.id,
        contractType: c.contractType,
        contractNumber: c.contractNumber,
      })),
  },
} as unknown as Pick<Prisma.TransactionClient, "contract">

const facilityLink = (
  targetContractId: string,
  over: { facilityId?: string; vendorId?: string; contractId?: string; ownerFacilityId?: string | null } = {},
) =>
  assertTieInCapitalLinkForFacility(db, {
    targetContractId,
    facilityId: over.facilityId ?? "fac-1",
    vendorId: over.vendorId ?? "v-a",
    contractId: over.contractId,
    ...(over.ownerFacilityId !== undefined && { ownerFacilityId: over.ownerFacilityId }),
  })

describe("assertTieInCapitalLinkForFacility (contract create, update and approval)", () => {
  it("accepts a capital contract of the same vendor owned by the caller's facility", async () => {
    await expect(facilityLink("cap-a")).resolves.toBe("cap-a")
  })

  it("refuses a capital contract that is only shared with the caller's facility", async () => {
    await expect(facilityLink("cap-a-shared")).rejects.toThrow(TIE_IN_LINK_NOT_FOUND_MESSAGE)
  })

  it("refuses a link on a contract another facility owns", async () => {
    await expect(facilityLink("cap-a", { ownerFacilityId: "fac-9" })).rejects.toThrow(
      TIE_IN_LINK_OWNER_MESSAGE,
    )
    await expect(facilityLink("cap-a", { ownerFacilityId: null })).rejects.toThrow(
      TIE_IN_LINK_OWNER_MESSAGE,
    )
    await expect(facilityLink("cap-a", { ownerFacilityId: "fac-1" })).resolves.toBe("cap-a")
  })

  it("refuses another facility's contract without revealing it exists", async () => {
    await expect(facilityLink("cap-other-fac")).rejects.toThrow(TIE_IN_LINK_NOT_FOUND_MESSAGE)
    await expect(facilityLink("does-not-exist")).rejects.toThrow(TIE_IN_LINK_NOT_FOUND_MESSAGE)
  })

  it("refuses another vendor's capital contract", async () => {
    await expect(facilityLink("cap-b")).rejects.toThrow(TIE_IN_LINK_OTHER_VENDOR_MESSAGE)
  })

  it("refuses a contract that is not a capital contract", async () => {
    await expect(facilityLink("usage-a")).rejects.toThrow(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
    await expect(facilityLink("tie-a")).rejects.toThrow(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
  })

  it("refuses a link to the contract itself", async () => {
    await expect(facilityLink("cap-a", { contractId: "cap-a" })).rejects.toThrow(TIE_IN_LINK_SELF_MESSAGE)
  })

  it("throws a TieInLinkError, a UserFacingError, so the message reaches the user", async () => {
    await expect(facilityLink("cap-b")).rejects.toBeInstanceOf(UserFacingError)
    await expect(facilityLink("cap-b")).rejects.toBeInstanceOf(TieInLinkError)
  })
})

const vendorRef = (
  reference: string,
  over: { vendorId?: string; divisionIds?: string[]; facilityId?: string | null } = {},
) =>
  resolveVendorTieInCapitalReference(db, {
    reference,
    vendorId: over.vendorId ?? "v-a",
    divisionIds: over.divisionIds,
    facilityId: over.facilityId === undefined ? "fac-1" : over.facilityId,
  })

describe("resolveVendorTieInCapitalReference (vendor submission)", () => {
  it("resolves the vendor's own capital contract by number or id to its id", async () => {
    await expect(vendorRef("CAP-1")).resolves.toBe("cap-a")
    await expect(vendorRef(" cap-a ")).resolves.toBe("cap-a")
  })

  it("matches the contract number trimmed and case-insensitively", async () => {
    await expect(vendorRef("cap-1")).resolves.toBe("cap-a")
    await expect(vendorRef("  Cap-1  ")).resolves.toBe("cap-a")
    await expect(vendorRef("cap-dup")).rejects.toThrow(TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE)
  })

  it("refuses a capital contract only shared with the submission's facility", async () => {
    await expect(vendorRef("CAP-SHARED")).rejects.toThrow(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE)
  })

  it("refuses another vendor's capital contract", async () => {
    await expect(vendorRef("CAP-B")).rejects.toThrow(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE)
    await expect(vendorRef("cap-b")).rejects.toThrow(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE)
  })

  it("refuses a capital contract at another facility than the submission's", async () => {
    await expect(vendorRef("CAP-2")).rejects.toThrow(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE)
  })

  it("refuses a capital contract in a division the caller cannot see", async () => {
    await expect(vendorRef("CAP-D2", { divisionIds: ["div-1"] })).rejects.toThrow(
      TIE_IN_REFERENCE_NOT_FOUND_MESSAGE,
    )
    await expect(vendorRef("CAP-D2", { divisionIds: ["div-2"] })).resolves.toBe("cap-a-div2")
  })

  it("refuses a contract that is not a capital contract", async () => {
    await expect(vendorRef("USE-1")).rejects.toThrow(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
  })

  it("refuses a number shared by two capital contracts", async () => {
    await expect(vendorRef("CAP-DUP")).rejects.toThrow(TIE_IN_REFERENCE_AMBIGUOUS_MESSAGE)
    await expect(vendorRef("cap-dup-2")).resolves.toBe("cap-dup-2")
  })
})

describe("tieInSiblingContractWhere (every capital schedule read)", () => {
  it("reads only tie-ins of the capital contract's own facility and vendor", () => {
    expect(tieInSiblingContractWhere({ id: "cap-a", facilityId: "fac-1", vendorId: "v-a" })).toEqual({
      tieInCapitalContractId: "cap-a",
      facilityId: "fac-1",
      vendorId: "v-a",
    })
  })

  it("leaves out a tie-in stranded by an earlier vendor change", () => {
    const rows: Row[] = [
      { id: "tie-ok", contractNumber: null, facilityId: "fac-1", vendorId: "v-a", vendorDivisionId: null, contractType: "tie_in", contractFacilities: [] },
      { id: "tie-stranded", contractNumber: null, facilityId: "fac-1", vendorId: "v-b", vendorDivisionId: null, contractType: "tie_in", contractFacilities: [] },
    ]
    const where = tieInSiblingContractWhere({ id: "cap-a", facilityId: "fac-1", vendorId: "v-a" })
    const linked = rows.map((r) => ({ ...r, tieInCapitalContractId: "cap-a" }))
    expect(linked.filter((r) => matches(r as Row, where)).map((r) => r.id)).toEqual(["tie-ok"])
  })

  it("reads nothing for a capital contract with no owning facility", () => {
    expect(tieInSiblingContractWhere({ id: "cap-a", facilityId: null, vendorId: "v-a" })).toEqual({
      id: { in: [] },
    })
  })
})

describe("capitalChangeStrandsTieInLinks", () => {
  const capital = { contractType: "capital", vendorId: "v-a" }
  it("strands incoming links when a capital contract changes vendor or leaves the capital type", () => {
    expect(capitalChangeStrandsTieInLinks(capital, { vendorId: "v-b" })).toBe(true)
    expect(capitalChangeStrandsTieInLinks(capital, { contractType: "tie_in" })).toBe(true)
    expect(capitalChangeStrandsTieInLinks(capital, { contractType: "usage", vendorId: "v-a" })).toBe(true)
  })
  it("leaves them when nothing that the link rule reads changes", () => {
    expect(capitalChangeStrandsTieInLinks(capital, {})).toBe(false)
    expect(capitalChangeStrandsTieInLinks(capital, { vendorId: "v-a", contractType: "capital" })).toBe(false)
  })
  it("never strands links for a contract that was not capital", () => {
    expect(capitalChangeStrandsTieInLinks({ contractType: "usage", vendorId: "v-a" }, { vendorId: "v-b", contractType: "capital" })).toBe(false)
  })
})

function lockingTx(rows: Row[]) {
  const order: string[] = []
  const tx = {
    $executeRaw: vi.fn(async (sql: TemplateStringsArray, id: string) => {
      order.push(`${/FOR SHARE/.test(sql.join("?")) ? "share" : /FOR UPDATE/.test(sql.join("?")) ? "update" : "none"}:${id}`)
      return 1
    }),
    contract: {
      findFirst: vi.fn(async ({ where }: { where: unknown }) => {
        order.push("read")
        return rows.find((r) => matches(r, where)) ?? null
      }),
      findMany: vi.fn(async () => {
        order.push("find")
        return [{ id: "tie-1" }]
      }),
      updateManyAndReturn: vi.fn(async () => {
        order.push("clear")
        return [{ id: "tie-1" }]
      }),
    },
  }
  return { tx: tx as unknown as Pick<Prisma.TransactionClient, "contract" | "$executeRaw">, order, raw: tx }
}

describe("recheckTieInCapitalLinkInTransaction", () => {
  const capitalRow: Row = {
    id: "cap-a",
    contractNumber: "CAP-1",
    facilityId: "fac-1",
    vendorId: "v-a",
    vendorDivisionId: null,
    contractType: "capital",
    contractFacilities: [],
  }
  it("share-locks the target before reading it", async () => {
    const { tx, order } = lockingTx([capitalRow])
    await expect(
      recheckTieInCapitalLinkInTransaction(tx, { targetContractId: "cap-a", facilityId: "fac-1", vendorId: "v-a" }),
    ).resolves.toBe("cap-a")
    expect(order).toEqual(["share:cap-a", "read"])
  })
  it("refuses a target deleted or retyped while the write waited", async () => {
    const { tx } = lockingTx([{ ...capitalRow, contractType: "usage" }])
    await expect(
      recheckTieInCapitalLinkInTransaction(tx, { targetContractId: "cap-a", facilityId: "fac-1", vendorId: "v-a" }),
    ).rejects.toThrow(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
    const { tx: empty } = lockingTx([])
    await expect(
      recheckTieInCapitalLinkInTransaction(empty, { targetContractId: "cap-a", facilityId: "fac-1", vendorId: "v-a" }),
    ).rejects.toThrow(TIE_IN_LINK_NOT_FOUND_MESSAGE)
  })
})

describe("unlinkIncomingTieInLinks", () => {
  it("locks the capital contract and its linked contracts for update in id order, then clears every link", async () => {
    const { tx, order, raw } = lockingTx([])
    await expect(unlinkIncomingTieInLinks(tx, "cap-a")).resolves.toEqual(["tie-1"])
    expect(order).toEqual(["find", "update:cap-a", "update:tie-1", "clear"])
    expect(raw.contract.updateManyAndReturn).toHaveBeenCalledWith({
      where: { tieInCapitalContractId: "cap-a" },
      data: { tieInCapitalContractId: null },
      select: { id: true },
    })
  })
})

describe("tieInLinksUnlinkedNotice", () => {
  it("names how many tie-in contracts were unlinked", () => {
    expect(tieInLinksUnlinkedNotice(0)).toBeNull()
    expect(tieInLinksUnlinkedNotice(1)).toMatch(/^1 linked tie-in contract was unlinked /)
    expect(tieInLinksUnlinkedNotice(3)).toMatch(/^3 linked tie-in contracts were unlinked /)
  })
})

describe("tie-in sibling reads go through the helper", () => {
  it("no file outside the helper filters contracts by the capital link", async () => {
    const root = path.resolve(__dirname, "../../..")
    const offenders: string[] = []
    async function walk(dir: string): Promise<void> {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) {
          if (e.name === "__tests__" || e.name === "generated") continue
          await walk(full)
        } else if (/\.tsx?$/.test(e.name)) {
          const rel = path.relative(root, full)
          if (rel === "lib/contracts/tie-in-capital-link.ts") continue
          const text = await fs.readFile(full, "utf8")
          if (/\bwhere\s*:\s*\{[^}]*\btieInCapitalContractId\s*:\s*(?!null\b)[\w$"'`{]/.test(text)) offenders.push(rel)
        }
      }
    }
    for (const dir of ["lib", "app", "components", "hooks"]) await walk(path.join(root, dir))
    expect(offenders).toEqual([])
  })
})

describe("lockContractRows", () => {
  it("locks in id order, once per row, with update winning over share", async () => {
    const { tx, order } = lockingTx([])
    await lockContractRows(tx, [
      { id: "c-9", mode: "update" },
      { id: "c-1", mode: "share" },
      { id: "c-9", mode: "share" },
      { id: "c-5", mode: "share" },
      { id: "c-5", mode: "update" },
    ])
    expect(order).toEqual(["share:c-1", "update:c-5", "update:c-9"])
  })

  it("takes the first lock on the same row for two contracts linking to each other, so they cannot deadlock", async () => {
    const a = lockingTx([])
    const b = lockingTx([])
    await lockContractRows(a.tx, [
      { id: "cap-x", mode: "update" },
      { id: "cap-y", mode: "share" },
    ])
    await lockContractRows(b.tx, [
      { id: "cap-y", mode: "update" },
      { id: "cap-x", mode: "share" },
    ])
    expect(a.order[0]?.split(":")[1]).toBe("cap-x")
    expect(b.order[0]?.split(":")[1]).toBe("cap-x")
  })
})
