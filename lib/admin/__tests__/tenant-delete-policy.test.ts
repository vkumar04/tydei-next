import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  FACILITY_RELATION_POLICY,
  FACILITY_SCALAR_REFERENCES,
  VENDOR_RELATION_POLICY,
  VENDOR_SCALAR_REFERENCES,
  confirmsTenantName,
  deleteBlockedMessage,
  describeDeleteBlockers,
  relationCountSelect,
} from "@/lib/admin/tenant-delete"

const SCHEMA = readFileSync(path.resolve(process.cwd(), "prisma/schema.prisma"), "utf8")

function modelNames(): Set<string> {
  return new Set([...SCHEMA.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]))
}

function modelBody(name: string): string {
  const start = SCHEMA.indexOf(`model ${name} {`)
  expect(start, `model ${name} missing from schema.prisma`).toBeGreaterThan(-1)
  return SCHEMA.slice(start, SCHEMA.indexOf("\n}", start))
}

function backRelations(name: string): string[] {
  const models = modelNames()
  const out: string[] = []
  for (const line of modelBody(name).split("\n").slice(1)) {
    const m = line.trim().match(/^(\w+)\s+(\w+)(\[\]|\?)?(\s|$)/)
    if (!m) continue
    const [, field, type, suffix] = m
    if (!models.has(type)) continue
    if (/@relation\([^)]*fields:/.test(line)) continue
    if (suffix === "[]" || suffix === "?") out.push(field)
  }
  return out.sort()
}

function inboundForeignKeys(target: string): string[] {
  const out: string[] = []
  for (const m of SCHEMA.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)\n\}/gm)) {
    for (const line of m[2].split("\n")) {
      const f = line.trim().match(/^(\w+)\s+(\w+)\??\s+@relation\(([^)]*)\)/)
      if (f && f[2] === target && /fields:/.test(f[3])) out.push(`${m[1]}.${f[1]}`)
    }
  }
  return out
}

function scalarTenantColumns(column: "facilityId" | "vendorId"): string[] {
  const out: string[] = []
  for (const m of SCHEMA.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)\n\}/gm)) {
    const lines = m[2].split("\n")
    const relationFields = new Set<string>()
    for (const line of lines) {
      const r = line.match(/@relation\([^)]*fields:\s*\[([^\]]*)\]/)
      if (r) for (const f of r[1].split(",")) relationFields.add(f.trim())
    }
    for (const line of lines) {
      const f = line.trim().match(/^(\w+)\s+String\??(\s|$)/)
      if (f && f[1] === column && !relationFields.has(column)) out.push(`${m[1]}.${column}`)
    }
  }
  return out.sort()
}

describe.each([
  ["facilityId", FACILITY_SCALAR_REFERENCES],
  ["vendorId", VENDOR_SCALAR_REFERENCES],
] as const)("plain %s columns with no Prisma relation", (column, references) => {
  it("are each classified as a delete blocker", () => {
    expect(
      Object.keys(references).sort(),
      `A model has a scalar ${column} column with no @relation, so the relation policy cannot see it. Add it to the scalar references in lib/admin/tenant-delete.ts.`,
    ).toEqual(scalarTenantColumns(column))
  })

  it("include the columns the review found", () => {
    expect(Object.keys(references)).toContain(
      column === "facilityId" ? "VendorCogRecord.facilityId" : "TieInBundleMember.vendorId",
    )
  })
})

describe.each([
  ["Facility", FACILITY_RELATION_POLICY],
  ["Vendor", VENDOR_RELATION_POLICY],
] as const)("%s delete policy", (model, policy) => {
  it("classifies every relation that points at the model as a blocker or a cleanup", () => {
    const classified = Object.keys(policy).sort()
    expect(
      classified,
      `A relation was added to or removed from ${model}. Classify it in lib/admin/tenant-delete.ts: business data is a blocker; only config or caches with no business meaning may be cleanup.`,
    ).toEqual(backRelations(model))
  })

  it("has one back-relation per inbound foreign key", () => {
    expect(backRelations(model).length).toBe(inboundForeignKeys(model).length)
  })

  it("counts every classified relation in one select", () => {
    const select = relationCountSelect<string>(policy)
    expect(Object.keys(select).sort()).toEqual(Object.keys(policy).sort())
    expect(Object.values(select).every((v) => v === true)).toBe(true)
  })
})

describe("cleanup relations", () => {
  it("are limited to config and caches", () => {
    const cleanup = (p: Record<string, { kind: string }>) =>
      Object.entries(p)
        .filter(([, rule]) => rule.kind === "cleanup")
        .map(([key]) => key)
        .sort()
    expect(cleanup(FACILITY_RELATION_POLICY)).toEqual([
      "facilityAssignments",
      "featureFlags",
      "rebateInsightCaches",
    ])
    expect(cleanup(VENDOR_RELATION_POLICY)).toEqual(["aliases", "renewalStageOverrides"])
  })

  it("keeps the silent-cascade relations from the audit as blockers", () => {
    for (const key of [
      "contractFacilities",
      "categoryMappings",
      "vendorNameMappings",
      "proposalEvaluations",
      "rebateInsightFlags",
      "pendingContracts",
      "contractPeriods",
      "alerts",
      "aiCredits",
      "proformaStatements",
      "payorVolumeDatasets",
    ] as const) {
      expect(FACILITY_RELATION_POLICY[key].kind, `facility ${key}`).toBe("blocker")
    }
    for (const key of [
      "pendingContracts",
      "divisions",
      "dividendProposals",
      "proformaStatements",
      "medicareRateSets",
      "medicareRateOverrides",
      "payorVolumeDatasets",
      "contractDcfLinks",
      "vendorCogRecords",
      "crossVendorTieInMembers",
    ] as const) {
      expect(VENDOR_RELATION_POLICY[key].kind, `vendor ${key}`).toBe("blocker")
    }
  })
})

describe("describeDeleteBlockers", () => {
  it("lists members first, then every non-zero blocker, and skips cleanup rows", () => {
    const counts = Object.fromEntries(
      Object.keys(FACILITY_RELATION_POLICY).map((k) => [k, 0]),
    ) as Record<keyof typeof FACILITY_RELATION_POLICY, number>
    counts.contractFacilities = 2
    counts.categoryMappings = 1
    counts.featureFlags = 1
    expect(describeDeleteBlockers(FACILITY_RELATION_POLICY, counts, 3)).toEqual([
      "3 active user(s)",
      "2 multi-facility contract participation(s)",
      "1 category mapping(s)",
    ])
  })

  it("is empty for an org with nothing but cleanup rows", () => {
    const counts = Object.fromEntries(
      Object.keys(VENDOR_RELATION_POLICY).map((k) => [k, 0]),
    ) as Record<keyof typeof VENDOR_RELATION_POLICY, number>
    counts.aliases = 4
    expect(describeDeleteBlockers(VENDOR_RELATION_POLICY, counts, 0)).toEqual([])
  })
})

describe("deleteBlockedMessage", () => {
  it("names what blocks the delete and points to deactivation", () => {
    const msg = deleteBlockedMessage("facility", "Lighthouse Surgical Center", ["2 contract(s)"])
    expect(msg).toContain("Lighthouse Surgical Center")
    expect(msg).toContain("2 contract(s)")
    expect(msg).toMatch(/Inactive/)
    expect(msg).toMatch(/Deactivated users are unlinked automatically/)
    expect(msg).not.toMatch(/Remove or deactivate its users/)
  })
})

describe("confirmsTenantName", () => {
  it("requires the exact name, ignoring surrounding whitespace", () => {
    expect(confirmsTenantName("Acme Ortho", "Acme Ortho")).toBe(true)
    expect(confirmsTenantName("Acme Ortho", "  Acme Ortho ")).toBe(true)
    expect(confirmsTenantName("Acme Ortho", "acme ortho")).toBe(false)
    expect(confirmsTenantName("Acme Ortho", "")).toBe(false)
    expect(confirmsTenantName("Acme Ortho", undefined)).toBe(false)
    expect(confirmsTenantName("", "")).toBe(false)
  })
})
