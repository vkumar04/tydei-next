import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import type { SendEmailInput } from "@/lib/email"
import type { ScheduledEmailCounts } from "@/lib/emails/scheduled/run"
import type { ScheduledEmailDeps } from "@/lib/emails/scheduled/types"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"

const sessionFacility = vi.hoisted(() => ({ id: "" }))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: sessionFacility.id },
    user: { id: "session-user" },
  })),
}))

vi.mock("@/lib/email", () => {
  class EmailSendError extends Error {
    readonly code: string | null
    readonly statusCode: number | null
    constructor(detail: string, code: string | null = null, statusCode: number | null = null) {
      super(`Email could not be sent: ${detail}`)
      this.name = "EmailSendError"
      this.code = code
      this.statusCode = statusCode
    }
  }
  return {
    EmailSendError,
    sendEmail: vi.fn(async () => {
      throw new Error("the real sendEmail must never run in tests")
    }),
  }
})

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const DAY = 24 * 60 * 60 * 1000
const TUESDAY = new Date("2026-12-08T14:00:00Z")
const MONDAY = new Date("2026-12-14T14:00:00Z")

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let runScheduledEmails: (
  args: { now: Date; startedAt?: number },
  overrides?: Partial<ScheduledEmailDeps>,
) => Promise<ScheduledEmailCounts>
let EmailSendErrorCtor: new (detail: string, code?: string | null, statusCode?: number | null) => Error

interface Sent {
  to: string
  subject: string
  html: string
  kind: string
  idempotencyKey: string
}

function recorder(fail?: (input: SendEmailInput) => Error | null) {
  const sent: Sent[] = []
  const send = vi.fn(async (input: SendEmailInput) => {
    const err = fail?.(input)
    if (err) throw err
    sent.push({
      to: input.to,
      subject: input.subject,
      html: input.html,
      kind: input.tags?.find((t) => t.name === "kind")?.value ?? "",
      idempotencyKey: input.idempotencyKey ?? "",
    })
    return { id: `email-${sent.length}` }
  })
  return { sent, send }
}

async function run(
  now: Date,
  send: ScheduledEmailDeps["send"],
  overrides: Partial<ScheduledEmailDeps> = {},
) {
  return runScheduledEmails(
    { now },
    { send, sleep: async () => undefined, minIntervalMs: 0, ...overrides },
  )
}

function to(sent: Sent[], kind: string, email: string): Sent[] {
  return sent.filter((s) => s.kind === kind && s.to === email)
}

const ids: Record<string, string> = {}

async function user(
  key: string,
  orgId: string,
  opts: { verified?: boolean; deactivated?: boolean; tier?: "super" | "advanced" | "user" } = {},
) {
  const u = await prisma.user.create({
    data: {
      name: key,
      email: `${key}@example.com`,
      emailVerified: opts.verified ?? true,
      deactivatedAt: opts.deactivated ? new Date("2026-01-01") : null,
    },
  })
  await prisma.member.create({
    data: { organizationId: orgId, userId: u.id, accessTier: opts.tier ?? "super" },
  })
  ids[key] = u.id
  return u
}

async function contract(
  key: string,
  data: {
    facilityId: string
    vendorId: string
    expiresInDays: number
    from: Date
    vendorDivisionId?: string
    additionalVendorIds?: string[]
  },
) {
  const midnight = Date.UTC(
    data.from.getUTCFullYear(),
    data.from.getUTCMonth(),
    data.from.getUTCDate(),
  )
  const c = await prisma.contract.create({
    data: {
      name: `Mail ${key}`,
      vendorId: data.vendorId,
      facilityId: data.facilityId,
      status: "active",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date(midnight + data.expiresInDays * DAY),
      vendorDivisionId: data.vendorDivisionId ?? null,
      additionalVendorIds: data.additionalVendorIds ?? [],
      isGrouped: (data.additionalVendorIds ?? []).length > 0,
    },
  })
  ids[key] = c.id
  return c
}

let alertSeq = 0
async function alert(data: {
  portal: "facility" | "vendor"
  facilityId?: string
  vendorId?: string
  contractId?: string
  alertType?: "off_contract" | "rebate_due" | "tier_threshold" | "expiring_contract" | "compliance" | "pricing_error"
  severity?: "high" | "medium" | "low"
  createdAt: Date
  metadata?: Record<string, unknown>
}) {
  alertSeq += 1
  return prisma.alert.create({
    data: {
      portalType: data.portal,
      alertType: data.alertType ?? "off_contract",
      title: `Mail alert ${alertSeq}`,
      description: `Description ${alertSeq}`,
      severity: data.severity ?? "medium",
      facilityId: data.facilityId ?? null,
      vendorId: data.vendorId ?? null,
      contractId: data.contractId ?? null,
      actionLink: data.portal === "vendor" ? "/vendor/alerts" : "/dashboard/alerts",
      createdAt: data.createdAt,
      metadata: { dedupeKey: `mail-test:${alertSeq}`, ...data.metadata },
    },
  })
}

d("scheduled emails (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    process.env.SCHEDULED_EMAILS = "on"
    delete process.env.RESEND_API_KEY
    ;({ prisma } = await import("@/lib/db"))
    ;({ runScheduledEmails } = await import("@/lib/emails/scheduled/run"))
    ;({ EmailSendError: EmailSendErrorCtor } = await import("@/lib/email"))

    const hs = await prisma.healthSystem.create({ data: { name: "Mail Health System" } })
    const orgA = await prisma.organization.create({
      data: {
        name: "Mail Facility A",
        slug: "mail-facility-a",
        metadata: JSON.stringify({}),
      },
    })
    const orgB = await prisma.organization.create({ data: { name: "Mail Facility B", slug: "mail-facility-b" } })
    const orgX = await prisma.organization.create({ data: { name: "Mail Facility X", slug: "mail-facility-x" } })
    const orgV = await prisma.organization.create({ data: { name: "Mail Vendor", slug: "mail-vendor" } })
    const orgW = await prisma.organization.create({ data: { name: "Mail Vendor W", slug: "mail-vendor-w" } })

    const facA = await prisma.facility.create({
      data: { name: "Mail Facility A", healthSystemId: hs.id, organizationId: orgA.id, status: "active" },
    })
    const facB = await prisma.facility.create({
      data: { name: "Mail Facility B", healthSystemId: hs.id, organizationId: orgB.id, status: "active" },
    })
    const facX = await prisma.facility.create({
      data: { name: "Mail Facility X", organizationId: orgX.id, status: "inactive" },
    })
    ids.facA = facA.id
    ids.facB = facB.id
    ids.facX = facX.id

    const vendor = await prisma.vendor.create({
      data: { name: "Mail Vendor", organizationId: orgV.id, status: "active" },
    })
    const vendorW = await prisma.vendor.create({
      data: { name: "Mail Vendor W", organizationId: orgW.id, status: "active" },
    })
    const vendorZ = await prisma.vendor.create({ data: { name: "Mail Vendor Z", status: "active" } })
    ids.vendor = vendor.id
    ids.vendorW = vendorW.id
    const divA = await prisma.vendorDivision.create({ data: { vendorId: vendor.id, name: "Div A", code: "A" } })
    const divB = await prisma.vendorDivision.create({ data: { vendorId: vendor.id, name: "Div B", code: "B" } })
    ids.divA = divA.id
    ids.divB = divB.id

    await user("fa1", orgA.id)
    await user("fa2", orgA.id, { tier: "user" })
    await user("fa3", orgA.id, { verified: false })
    await user("fa4", orgA.id, { deactivated: true })
    await user("fa5", orgA.id)
    await user("fb1", orgB.id)
    await user("fx1", orgX.id)
    await user("vsuper", orgV.id, { tier: "super" })
    await user("vA", orgV.id, { tier: "user" })
    await user("vB", orgV.id, { tier: "user" })
    await user("vUnverified", orgV.id, { verified: false })
    await user("wu", orgW.id)
    await prisma.divisionMember.create({ data: { divisionId: divA.id, userId: ids.vA } })
    await prisma.divisionMember.create({ data: { divisionId: divB.id, userId: ids.vB } })

    await prisma.organization.update({
      where: { id: orgA.id },
      data: {
        metadata: JSON.stringify({
          userNotificationPrefs: {
            [ids.fa2]: {
              expiringContracts: true,
              tierThresholds: true,
              rebateDue: true,
              paymentDue: true,
              offContract: false,
              pricingErrors: true,
              compliance: true,
              emailEnabled: true,
              inAppEnabled: true,
            },
            [ids.fa5]: {
              expiringContracts: false,
              tierThresholds: true,
              rebateDue: true,
              paymentDue: true,
              offContract: true,
              pricingErrors: true,
              compliance: true,
              emailEnabled: true,
              inAppEnabled: true,
            },
          },
        }),
      },
    })

    await contract("cA", {
      facilityId: facA.id,
      vendorId: vendor.id,
      expiresInDays: 20,
      from: TUESDAY,
      vendorDivisionId: divA.id,
      additionalVendorIds: [vendorW.id],
    })
    await contract("cB", {
      facilityId: facA.id,
      vendorId: vendor.id,
      expiresInDays: 21,
      from: TUESDAY,
      vendorDivisionId: divB.id,
    })
    await contract("cU", { facilityId: facA.id, vendorId: vendor.id, expiresInDays: 22, from: TUESDAY })
    await contract("cBfac", { facilityId: facB.id, vendorId: vendorZ.id, expiresInDays: 400, from: TUESDAY })
    await contract("cX", { facilityId: facX.id, vendorId: vendorZ.id, expiresInDays: 10, from: TUESDAY })

    for (const [facilityId, contractId, amount, status] of [
      [facA.id, ids.cA, 1200, "on_contract"],
      [facA.id, ids.cU, 300, "price_variance"],
      [facA.id, null, 450, "off_contract_item"],
      [facB.id, ids.cBfac, 99_000, "on_contract"],
    ] as const) {
      await prisma.cOGRecord.create({
        data: {
          facilityId,
          vendorId: vendor.id,
          contractId,
          inventoryNumber: `INV-${amount}`,
          inventoryDescription: "Mail fixture",
          unitCost: amount,
          extendedPrice: amount,
          transactionDate: new Date("2026-11-02"),
          matchStatus: status,
        },
      })
    }
    await prisma.rebate.create({
      data: {
        contractId: ids.cA,
        facilityId: facA.id,
        rebateEarned: 75,
        payPeriodStart: new Date("2026-07-01"),
        payPeriodEnd: new Date("2026-09-30"),
      },
    })
  }, 180_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (ctx) await teardownTestDb(ctx)
  })

  it("1. sends nothing and writes no claim while SCHEDULED_EMAILS is unset", async () => {
    delete process.env.SCHEDULED_EMAILS
    try {
      await alert({ portal: "facility", facilityId: ids.facA, createdAt: TUESDAY })
      const { sent, send } = recorder()
      const counts = await run(TUESDAY, send)
      expect(counts.enabled).toBe(false)
      expect(send).not.toHaveBeenCalled()
      expect(sent).toHaveLength(0)
      expect(await prisma.emailSend.count()).toBe(0)
    } finally {
      process.env.SCHEDULED_EMAILS = "on"
      await prisma.alert.deleteMany({})
    }
  })

  it("2/10. emails new facility alerts from the last 24h, cron-made or not, to opted-in, verified, active home-org members only", async () => {
    await alert({ portal: "facility", facilityId: ids.facA, alertType: "off_contract", createdAt: TUESDAY })
    await alert({ portal: "facility", facilityId: ids.facA, alertType: "expiring_contract", createdAt: TUESDAY })
    await alert({ portal: "facility", facilityId: ids.facX, alertType: "off_contract", createdAt: TUESDAY })
    await alert({
      portal: "facility",
      facilityId: ids.facA,
      alertType: "off_contract",
      createdAt: new Date(TUESDAY.getTime() - 2 * 3_600_000),
    })
    await alert({
      portal: "facility",
      facilityId: ids.facA,
      alertType: "off_contract",
      createdAt: new Date(TUESDAY.getTime() - 25 * 3_600_000),
    })
    const { sent, send } = recorder()
    const counts = await run(TUESDAY, send)
    const alertMails = sent.filter((s) => s.kind === "alert")
    expect(alertMails.map((s) => s.to).sort()).toEqual([
      "fa1@example.com",
      "fa1@example.com",
      "fa5@example.com",
      "fa5@example.com",
    ])
    expect(counts.alerts).toBe(4)
    expect(sent.some((s) => s.to.startsWith("fa3") || s.to.startsWith("fa4") || s.to.startsWith("fx1"))).toBe(false)
    expect(to(sent, "alert", "fb1@example.com")).toHaveLength(0)
    expect(to(sent, "renewal", "fa5@example.com")).toHaveLength(0)

    const rows = await prisma.emailSend.findMany({ select: { createdAt: true, sentAt: true } })
    for (const r of rows) {
      expect(Math.abs(r.createdAt.getTime() - Date.now())).toBeLessThan(10 * 60_000)
      expect(Math.abs((r.sentAt ?? r.createdAt).getTime() - Date.now())).toBeLessThan(10 * 60_000)
    }

    const renewals = to(sent, "renewal", "fa1@example.com").map((s) => s.subject).sort()
    expect(renewals).toEqual([
      '[TYDEi] Contract "Mail cA" expires in 20 days',
      '[TYDEi] Contract "Mail cB" expires in 21 days',
      '[TYDEi] Contract "Mail cU" expires in 22 days',
    ])
    expect(to(sent, "renewal", "wu@example.com")).toHaveLength(0)
    expect(sent.some((s) => s.subject.includes("Mail cX"))).toBe(false)
  })

  it("6/7. sends renewal reminders: facility owners, vendor primary by division, never the grouped secondary vendor", async () => {
    const { sent, send } = recorder()
    await run(TUESDAY, send)
    expect(sent.filter((s) => s.kind === "renewal")).toHaveLength(0)

    const fa1 = await prisma.emailSend.findMany({
      where: { recipient: ids.fa1, kind: "renewal" },
      select: { key: true, sentAt: true },
    })
    const cAExpiry = (await prisma.contract.findUniqueOrThrow({ where: { id: ids.cA } })).expirationDate
    expect(fa1.filter((r) => r.key.startsWith(`renewal:${ids.cA}:`)).map((r) => r.key).sort()).toEqual(
      [180, 30, 90].map((t) => `renewal:${ids.cA}:${cAExpiry.toISOString()}:${t}`).sort(),
    )
    expect(fa1.every((r) => r.sentAt !== null)).toBe(true)
  })

  it("5. a second run sends nothing again", async () => {
    const { sent, send } = recorder()
    await run(new Date(TUESDAY.getTime() + 3_600_000), send)
    expect(sent).toHaveLength(0)
  })

  it("6. restarts renewal reminders when the expiration date is extended", async () => {
    await prisma.contract.update({
      where: { id: ids.cU },
      data: { expirationDate: new Date(Date.UTC(2026, 11, 8) + 85 * DAY) },
    })
    const { sent, send } = recorder()
    await run(TUESDAY, send)
    const fa1 = to(sent, "renewal", "fa1@example.com")
    expect(fa1).toHaveLength(1)
    expect(fa1[0].subject).toContain("Mail cU")
    expect(fa1[0].subject).toContain("85 days")
  })

  it("8/12. sends the weekly digest once on Monday from 13:00 UTC, per facility, with only that facility's figures", async () => {
    const tuesday = recorder()
    await run(new Date("2026-12-15T14:00:00Z"), tuesday.send)
    expect(tuesday.sent.filter((s) => s.kind === "digest")).toHaveLength(0)

    const early = recorder()
    await run(new Date("2026-12-14T12:00:00Z"), early.send)
    expect(early.sent.filter((s) => s.kind === "digest")).toHaveLength(0)

    const first = recorder()
    await run(MONDAY, first.send)
    const digests = first.sent.filter((s) => s.kind === "digest")
    expect(digests.map((s) => s.to).sort()).toEqual(
      ["fa1@example.com", "fa2@example.com", "fa5@example.com", "fb1@example.com"],
    )
    const facA = digests.find((s) => s.to === "fa1@example.com")!
    expect(facA.subject).toBe("[TYDEi] Weekly Summary for Mail Facility A")
    expect(facA.html).toContain("$1,950")
    expect(facA.html).not.toContain("99,000")
    expect(facA.html).toContain("Rebates earned YTD (cash + capital)")

    const again = recorder()
    await run(new Date("2026-12-14T15:00:00Z"), again.send)
    expect(again.sent.filter((s) => s.kind === "digest")).toHaveLength(0)
  })

  it("8. digest figures equal the facility dashboard on the same day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(MONDAY)
    try {
      sessionFacility.id = ids.facA
      const { getDashboardKPISummary } = await import("@/lib/actions/dashboard/kpi")
      const { loadWeeklyDigestProps } = await import("@/lib/emails/scheduled/digest")
      const { offContractSpendYTD } = await import("@/lib/dashboard/off-contract-spend")
      const kpi = await getDashboardKPISummary()
      const digest = await loadWeeklyDigestProps({ id: ids.facA, name: "Mail Facility A" }, MONDAY)
      expect(digest).toMatchObject({
        activeContracts: kpi.activeContractsCount,
        expiringContracts: kpi.expiringContractsCount,
        totalSpend: kpi.totalSpendYTD,
        rebatesEarned: kpi.totalRebatesEarnedYTD,
        offContractSpend: offContractSpendYTD(kpi),
      })
      expect(digest.totalSpend).toBe(1950)
      expect(digest.offContractSpend).toBe(450)
      expect(digest.rebatesEarned).toBe(75)
      expect(digest.activeContracts + digest.expiringContracts).toBeGreaterThan(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("3. a division-A vendor alert reaches the A member and the super member, not the B member or the secondary vendor", async () => {
    const runStart = new Date(TUESDAY.getTime() + 2 * 3_600_000)
    await alert({
      portal: "vendor",
      vendorId: ids.vendor,
      contractId: ids.cA,
      alertType: "tier_threshold",
      createdAt: runStart,
      metadata: { facility_name: "Mail Facility A", contract_name: "Mail cA" },
    })
    const { sent, send } = recorder()
    await run(runStart, send)
    const alertMails = sent.filter((s) => s.kind === "alert")
    expect(alertMails.map((s) => s.to).sort()).toEqual(["vA@example.com", "vsuper@example.com"])
    expect(alertMails[0].html).toContain("Mail Facility A")
    expect(alertMails[0].html).not.toContain("Mail Vendor")
  })

  it("7. vendor renewals: division members get own-division and undivisioned primary contracts; the secondary vendor gets none", async () => {
    const vA = await prisma.emailSend.findMany({ where: { recipient: ids.vA, kind: "renewal", sentAt: { not: null } } })
    const vB = await prisma.emailSend.findMany({ where: { recipient: ids.vB, kind: "renewal", sentAt: { not: null } } })
    const vs = await prisma.emailSend.findMany({ where: { recipient: ids.vsuper, kind: "renewal", sentAt: { not: null } } })
    const wu = await prisma.emailSend.count({ where: { recipient: ids.wu } })
    const contractsOf = (rows: Array<{ key: string }>) => [...new Set(rows.map((r) => r.key.split(":")[1]))].sort()
    expect(contractsOf(vA)).toEqual([ids.cA, ids.cU].sort())
    expect(contractsOf(vB)).toEqual([ids.cB, ids.cU].sort())
    expect(contractsOf(vs)).toEqual([ids.cA, ids.cB, ids.cU].sort())
    expect(wu).toBe(0)
  })

  it("4. eight new alerts for one user send five, high severity first", async () => {
    const runStart = new Date(TUESDAY.getTime() + 3 * 3_600_000)
    const severities = ["low", "medium", "high", "low", "medium", "high", "low", "medium"] as const
    for (const [i, severity] of severities.entries()) {
      await alert({
        portal: "facility",
        facilityId: ids.facB,
        alertType: "rebate_due",
        severity,
        createdAt: new Date(runStart.getTime() + i * 1000),
      })
    }
    const { sent, send } = recorder()
    await run(runStart, send)
    const mails = to(sent, "alert", "fb1@example.com")
    expect(mails).toHaveLength(5)
    const titles = mails.map((m) => m.subject)
    const sevOf = async (subject: string) =>
      (await prisma.alert.findFirstOrThrow({ where: { title: subject.split(": ").slice(1).join(": ") } })).severity
    expect(await Promise.all(titles.slice(0, 2).map(sevOf))).toEqual(["high", "high"])
    expect(await Promise.all(titles.slice(2).map(sevOf))).toEqual(["medium", "medium", "medium"])

    const skipped = await prisma.emailSend.findMany({
      where: { recipient: ids.fb1, kind: "alert", skipped: true },
    })
    expect(skipped).toHaveLength(3)
    expect(skipped.every((r) => r.sentAt !== null)).toBe(true)
    const later = recorder()
    await run(new Date(runStart.getTime() + 3_600_000), later.send)
    expect(to(later.sent, "alert", "fb1@example.com")).toHaveLength(0)
  })

  it("9. a Resend failure is logged without the address, writes no claim, the others still go, and the next run retries", async () => {
    const runStart = new Date(TUESDAY.getTime() + 4 * 3_600_000)
    const a = await alert({
      portal: "vendor",
      vendorId: ids.vendor,
      contractId: ids.cU,
      alertType: "tier_threshold",
      createdAt: runStart,
    })
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const failing = recorder((input) =>
      input.to === "vA@example.com" ? new EmailSendErrorCtor("mailbox unavailable", "validation_error", 422) : null,
    )
    const counts = await run(runStart, failing.send)
    expect(failing.sent.filter((s) => s.kind === "alert").map((s) => s.to).sort()).toEqual([
      "vB@example.com",
      "vsuper@example.com",
    ])
    expect(counts.failures).toBe(1)
    const key = `alert:vendor:${ids.vendor}:${(a.metadata as { dedupeKey: string }).dedupeKey}`
    expect(await prisma.emailSend.count({ where: { key, recipient: ids.vA } })).toBe(0)
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("@example.com")
    consoleError.mockRestore()

    const retry = recorder()
    await run(new Date(runStart.getTime() + 3_600_000), retry.send)
    expect(retry.sent.filter((s) => s.kind === "alert").map((s) => s.to)).toEqual(["vA@example.com"])
  })

  it("R1. two overlapping runs send each email once", async () => {
    const runStart = new Date(TUESDAY.getTime() + 5 * 3_600_000)
    await alert({ portal: "facility", facilityId: ids.facB, alertType: "off_contract", createdAt: runStart })
    await alert({ portal: "facility", facilityId: ids.facA, alertType: "rebate_due", createdAt: runStart })
    const first = recorder()
    const second = recorder()
    await Promise.all([run(runStart, first.send), run(runStart, second.send)])
    const all = [...first.sent, ...second.sent].filter((s) => s.kind === "alert")
    expect(all.map((s) => s.to).sort()).toEqual([
      "fa1@example.com",
      "fa2@example.com",
      "fa5@example.com",
      "fb1@example.com",
    ])
    expect(new Set(all.map((s) => s.idempotencyKey)).size).toBe(all.length)
  })

  it("1. a sent alert key lapses after 30 days, so the same dedupe key in a later period emails again", async () => {
    const now = new Date(TUESDAY.getTime() + 6 * 3_600_000)
    const first = await alert({
      portal: "facility",
      facilityId: ids.facB,
      alertType: "rebate_due",
      createdAt: now,
      metadata: { dedupeKey: "rebate_due:lapse-contract" },
    })
    const r1 = recorder()
    await run(now, r1.send)
    expect(to(r1.sent, "alert", "fb1@example.com")).toHaveLength(1)
    await prisma.alert.update({ where: { id: first.id }, data: { status: "resolved" } })

    const key = `alert:facility:${ids.facB}:rebate_due:lapse-contract`
    await prisma.emailSend.updateMany({
      where: { key, recipient: ids.fb1 },
      data: { sentAt: new Date(Date.now() - 29 * DAY) },
    })
    const later = new Date(now.getTime() + 3_600_000)
    await alert({
      portal: "facility",
      facilityId: ids.facB,
      alertType: "rebate_due",
      createdAt: later,
      metadata: { dedupeKey: "rebate_due:lapse-contract" },
    })
    const r2 = recorder()
    await run(later, r2.send)
    expect(to(r2.sent, "alert", "fb1@example.com")).toHaveLength(0)

    await prisma.emailSend.updateMany({
      where: { key, recipient: ids.fb1 },
      data: { sentAt: new Date(Date.now() - 31 * DAY) },
    })
    const r3 = recorder()
    await run(new Date(later.getTime() + 60_000), r3.send)
    expect(to(r3.sent, "alert", "fb1@example.com")).toHaveLength(1)
  })

  it("5. a claim takes the real clock, so a run whose now is hours ahead cannot reclaim a fresh in-flight claim", async () => {
    const now = new Date(TUESDAY.getTime() + 8 * 3_600_000)
    const a = await alert({
      portal: "facility",
      facilityId: ids.facB,
      alertType: "off_contract",
      createdAt: now,
    })
    const key = `alert:facility:${ids.facB}:${(a.metadata as { dedupeKey: string }).dedupeKey}`
    await prisma.emailSend.create({ data: { kind: "alert", key, recipient: ids.fb1 } })
    const r = recorder()
    await run(new Date(now.getTime() + 3 * 3_600_000), r.send)
    expect(to(r.sent, "alert", "fb1@example.com")).toHaveLength(0)
    await prisma.emailSend.updateMany({
      where: { key, recipient: ids.fb1 },
      data: { createdAt: new Date(Date.now() - 2 * 3_600_000) },
    })
    const retry = recorder()
    await run(new Date(now.getTime() + 3 * 3_600_000), retry.send)
    expect(to(retry.sent, "alert", "fb1@example.com")).toHaveLength(1)
  })

  it("4. stops at the per-run send cap and leaves the rest for the next run", async () => {
    const now = new Date(TUESDAY.getTime() + 12 * 3_600_000)
    await alert({ portal: "facility", facilityId: ids.facB, alertType: "compliance", createdAt: now })
    await alert({ portal: "facility", facilityId: ids.facB, alertType: "pricing_error", createdAt: now })
    const vi1 = vi.spyOn(console, "info").mockImplementation(() => undefined)
    const capped = recorder()
    const counts = await run(now, capped.send, { maxSends: 1 })
    expect(capped.sent.filter((s) => s.kind === "alert")).toHaveLength(1)
    expect(counts.budgetExhausted).toBe(true)
    vi1.mockRestore()
    const rest = recorder()
    const next = await run(new Date(now.getTime() + 3_600_000), rest.send)
    expect(rest.sent.filter((s) => s.kind === "alert")).toHaveLength(1)
    expect(next.budgetExhausted).toBe(false)
  })

  it("9. prunes sent rows older than 120 days, keeping renewal keys whose term has not ended", async () => {
    const old = new Date(Date.now() - 121 * DAY)
    const recent = new Date(Date.now() - 10 * DAY)
    const future = new Date(Date.now() + 200 * DAY).toISOString()
    const past = new Date(Date.now() - 5 * DAY).toISOString()
    await prisma.emailSend.createMany({
      data: [
        { kind: "alert", key: "prune:alert-old", recipient: "u", sentAt: old, createdAt: old },
        { kind: "alert", key: "prune:alert-recent", recipient: "u", sentAt: recent, createdAt: recent },
        { kind: "digest", key: "prune:digest-old", recipient: "u", sentAt: old, createdAt: old },
        { kind: "renewal", key: `renewal:prune-ended:${past}:180`, recipient: "u", sentAt: old, createdAt: old },
        { kind: "renewal", key: `renewal:prune-live:${future}:180`, recipient: "u", sentAt: old, createdAt: old },
        { kind: "alert", key: "prune:unsent-old", recipient: "u", sentAt: null, createdAt: old },
      ],
    })
    const counts = await run(new Date(TUESDAY.getTime() + 20 * 3_600_000), recorder().send)
    expect(counts.pruned).toBe(4)
    const left = await prisma.emailSend.findMany({ where: { recipient: "u" }, select: { key: true } })
    expect(left.map((r) => r.key).sort()).toEqual(
      ["prune:alert-recent", `renewal:prune-live:${future}:180`].sort(),
    )
  })

  it("9. a 5xx keeps the claim unsent and the stale reclaim retries with the same idempotency key", async () => {
    const now = new Date(TUESDAY.getTime() + 22 * 3_600_000)
    const a = await alert({ portal: "facility", facilityId: ids.facB, alertType: "off_contract", createdAt: now })
    const key = `alert:facility:${ids.facB}:${(a.metadata as { dedupeKey: string }).dedupeKey}`
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const failing = recorder((input) =>
      input.to === "fb1@example.com" ? new EmailSendErrorCtor("upstream", "application_error", 502) : null,
    )
    const attempted: string[] = []
    const send = vi.fn(async (input: SendEmailInput) => {
      if (input.to === "fb1@example.com") attempted.push(input.idempotencyKey ?? "")
      return failing.send(input)
    })
    await run(now, send)
    consoleError.mockRestore()
    const row = await prisma.emailSend.findUniqueOrThrow({
      where: { key_recipient: { key, recipient: ids.fb1 } },
    })
    expect(row.sentAt).toBeNull()

    const soon = recorder()
    await run(new Date(now.getTime() + 60_000), soon.send)
    expect(to(soon.sent, "alert", "fb1@example.com")).toHaveLength(0)

    await prisma.emailSend.update({
      where: { id: row.id },
      data: { createdAt: new Date(Date.now() - 2 * 3_600_000) },
    })
    const retry = recorder()
    await run(new Date(now.getTime() + 2 * 60_000), retry.send)
    const resent = to(retry.sent, "alert", "fb1@example.com")
    expect(resent).toHaveLength(1)
    expect(resent[0].idempotencyKey).toBe(attempted[0])
    expect(resent[0].idempotencyKey).toBe(`alert:${row.id}`)
  })

  it("4. counts the time budget from the route's start, so a run that starts late sends nothing", async () => {
    const now = new Date(TUESDAY.getTime() + 23 * 3_600_000)
    await alert({ portal: "facility", facilityId: ids.facB, alertType: "off_contract", createdAt: now })
    const r = recorder()
    const counts = await runScheduledEmails(
      { now, startedAt: Date.now() - 150_000 },
      { send: r.send, sleep: async () => undefined, minIntervalMs: 0 },
    )
    expect(r.sent).toHaveLength(0)
    expect(counts.budgetExhausted).toBe(true)
  })
})
