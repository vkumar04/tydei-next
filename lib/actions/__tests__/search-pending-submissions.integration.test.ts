import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"

const caller = vi.hoisted(() => ({
  authUserId: "",
  divisionIds: undefined as string[] | undefined,
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => caller.divisionIds),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: caller.authUserId } })),
}))

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let search: typeof import("@/lib/actions/search")

const ids = {
  facilityA: "",
  facilityB: "",
  vendorA: "",
  vendorB: "",
  divisionOne: "",
  divisionTwo: "",
  facilityAUser: "",
  facilityBUser: "",
  vendorAUser: "",
  vendorBUser: "",
}

async function namesFor(userId: string, divisionIds: string[] | undefined, query: string) {
  caller.authUserId = userId
  caller.divisionIds = divisionIds
  const res = await search.globalSearch(query)
  return res.submissions.map((s) => s.name).sort()
}

d("global search over pending submissions (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    ;({ prisma } = await import("@/lib/db"))
    search = await import("@/lib/actions/search")

    const org = (slug: string) => prisma.organization.create({ data: { name: slug, slug } })
    const [facOrgA, facOrgB, venOrgA, venOrgB] = await Promise.all([
      org("search-fac-a"),
      org("search-fac-b"),
      org("search-ven-a"),
      org("search-ven-b"),
    ])
    const facilityA = await prisma.facility.create({
      data: { name: "Lighthouse Surgical Center", organizationId: facOrgA.id },
    })
    const facilityB = await prisma.facility.create({
      data: { name: "Harbor Clinic", organizationId: facOrgB.id },
    })
    const vendorA = await prisma.vendor.create({
      data: { name: "Alpha Ortho", organizationId: venOrgA.id },
    })
    const vendorB = await prisma.vendor.create({
      data: { name: "Beta Spine", organizationId: venOrgB.id },
    })
    const divisionOne = await prisma.vendorDivision.create({
      data: { vendorId: vendorA.id, name: "Joints", code: "JNT" },
    })
    const divisionTwo = await prisma.vendorDivision.create({
      data: { vendorId: vendorA.id, name: "Trauma", code: "TRM" },
    })
    const user = (email: string, role: "facility" | "vendor") =>
      prisma.user.create({ data: { name: email, email, role } })
    const [facilityAUser, facilityBUser, vendorAUser, vendorBUser] = await Promise.all([
      user("buyer-a@search.test", "facility"),
      user("buyer-b@search.test", "facility"),
      user("rep-a@search.test", "vendor"),
      user("rep-b@search.test", "vendor"),
    ])
    await prisma.member.createMany({
      data: [
        { organizationId: facOrgA.id, userId: facilityAUser.id },
        { organizationId: facOrgB.id, userId: facilityBUser.id },
        { organizationId: venOrgA.id, userId: vendorAUser.id },
        { organizationId: venOrgB.id, userId: vendorBUser.id },
      ],
    })
    Object.assign(ids, {
      facilityA: facilityA.id,
      facilityB: facilityB.id,
      vendorA: vendorA.id,
      vendorB: vendorB.id,
      divisionOne: divisionOne.id,
      divisionTwo: divisionTwo.id,
      facilityAUser: facilityAUser.id,
      facilityBUser: facilityBUser.id,
      vendorAUser: vendorAUser.id,
      vendorBUser: vendorBUser.id,
    })
  }, 240_000)

  afterAll(async () => {
    if (ctx) await teardownTestDb(ctx)
  })

  beforeEach(async () => {
    await prisma.pendingContract.deleteMany({})
    const row = (
      contractName: string,
      vendor: "A" | "B",
      facility: "A" | "B",
      extra: Record<string, unknown> = {},
    ) => ({
      contractName,
      vendorId: vendor === "A" ? ids.vendorA : ids.vendorB,
      vendorName: vendor === "A" ? "Alpha Ortho" : "Beta Spine",
      facilityId: facility === "A" ? ids.facilityA : ids.facilityB,
      facilityName: facility === "A" ? "Lighthouse Surgical Center" : "Harbor Clinic",
      totalValue: 987654,
      notes: "secret negotiating note",
      ...extra,
    })
    await prisma.pendingContract.createMany({
      data: [
        row("Knee Undivisioned", "A", "A"),
        row("Knee Joints", "A", "A", { vendorDivisionId: ids.divisionOne }),
        row("Knee Trauma", "A", "A", { vendorDivisionId: ids.divisionTwo }),
        row("Knee Draft", "A", "A", { status: "draft" }),
        row("Knee Harbor", "A", "B"),
        row("Knee Approved", "A", "A", { status: "approved" }),
        row("Knee Beta", "B", "A", { status: "revision_requested" }),
        row("Knee Beta Draft", "B", "A", { status: "draft" }),
      ],
    })
  })

  it("a facility sees its own non-draft, unapproved submissions from every vendor", async () => {
    expect(await namesFor(ids.facilityAUser, undefined, "knee")).toEqual([
      "Knee Beta",
      "Knee Joints",
      "Knee Trauma",
      "Knee Undivisioned",
    ])
  })

  it("a facility never sees another facility's submission or any vendor draft", async () => {
    expect(await namesFor(ids.facilityBUser, undefined, "knee")).toEqual(["Knee Harbor"])
    expect(await namesFor(ids.facilityAUser, undefined, "draft")).toEqual([])
  })

  it("a facility matches on vendor name and contract number, case-insensitively", async () => {
    await prisma.pendingContract.updateMany({
      where: { contractName: "Knee Beta" },
      data: { contractNumber: "BS-2027-01" },
    })
    expect(await namesFor(ids.facilityAUser, undefined, "BETA SPINE")).toEqual(["Knee Beta"])
    expect(await namesFor(ids.facilityAUser, undefined, "bs-2027")).toEqual(["Knee Beta"])
  })

  it("a super vendor sees its own submissions, drafts included, and never another vendor's", async () => {
    expect(await namesFor(ids.vendorAUser, undefined, "knee")).toEqual([
      "Knee Draft",
      "Knee Harbor",
      "Knee Joints",
      "Knee Trauma",
      "Knee Undivisioned",
    ])
    expect(await namesFor(ids.vendorBUser, undefined, "knee")).toEqual([
      "Knee Beta",
      "Knee Beta Draft",
    ])
    expect(await namesFor(ids.vendorAUser, undefined, "beta")).toEqual([])
  })

  it("a restricted vendor never sees another division's submission", async () => {
    const restricted = await namesFor(ids.vendorAUser, [ids.divisionOne], "knee")
    expect(restricted).toEqual(["Knee Draft", "Knee Harbor", "Knee Joints", "Knee Undivisioned"])
    expect(restricted).not.toContain("Knee Trauma")
    expect(await namesFor(ids.vendorAUser, [], "knee")).toEqual([
      "Knee Draft",
      "Knee Harbor",
      "Knee Undivisioned",
    ])
  })

  it("a vendor matches on facility name", async () => {
    expect(await namesFor(ids.vendorAUser, undefined, "harbor clinic")).toEqual(["Knee Harbor"])
  })

  it("returns identifying fields only and caps at five", async () => {
    caller.authUserId = ids.vendorAUser
    caller.divisionIds = undefined
    await prisma.pendingContract.createMany({
      data: Array.from({ length: 4 }, (_, i) => ({
        contractName: `Knee Extra ${i}`,
        vendorId: ids.vendorA,
        vendorName: "Alpha Ortho",
        facilityId: ids.facilityA,
        facilityName: "Lighthouse Surgical Center",
      })),
    })
    const res = await search.globalSearch("knee")
    expect(res.submissions).toHaveLength(5)
    const serialized = JSON.stringify(res.submissions)
    expect(serialized).not.toContain("987654")
    expect(serialized).not.toContain("secret negotiating note")
    for (const hit of res.submissions) {
      expect(Object.keys(hit).sort()).toEqual(["description", "href", "id", "name", "type"])
      expect(hit.href).toBe(`/vendor/contracts/pending/${hit.id}/edit`)
    }
  })
})
