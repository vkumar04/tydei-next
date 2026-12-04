import { describe, it, expect, vi, beforeEach } from "vitest"

type Tier = "super" | "advanced" | "user"

interface Member {
  userId: string
  email: string
  accessTier: Tier
  divisions: string[]
}

const {
  state,
  pendingFindUniqueOrThrowMock,
  vendorFindUniqueMock,
  divisionCountMock,
  divisionMemberFindManyMock,
  createInAppMock,
  sendEmailMock,
  renderDecisionMock,
  requireFacilityMock,
} = vi.hoisted(() => ({
  state: { members: [] as Member[], divisionCount: 2 },
  pendingFindUniqueOrThrowMock: vi.fn(),
  vendorFindUniqueMock: vi.fn(),
  divisionCountMock: vi.fn(),
  divisionMemberFindManyMock: vi.fn(),
  createInAppMock: vi.fn(),
  sendEmailMock: vi.fn(),
  renderDecisionMock: vi.fn(),
  requireFacilityMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    pendingContract: { findUniqueOrThrow: pendingFindUniqueOrThrowMock },
    vendor: { findUnique: vendorFindUniqueMock },
    vendorDivision: { count: divisionCountMock },
    divisionMember: { findMany: divisionMemberFindManyMock },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: requireFacilityMock,
  requireAuth: vi.fn(),
}))
vi.mock("@/lib/notifications/in-app-helper", () => ({
  createInAppNotificationsInternal: createInAppMock,
}))
vi.mock("@/lib/email", () => ({ sendEmail: sendEmailMock }))
vi.mock("@/lib/emails/render", () => ({
  pendingContractSubmittedEmail: vi.fn(),
  pendingContractDecisionEmail: renderDecisionMock,
}))

import {
  notifyVendorOfPendingDecision,
  vendorMembersWhoCanSeeSubmission,
} from "@/lib/actions/notifications"
import { memberCanSeeDivisionItem } from "@/lib/emails/scheduled/recipients"

const MEMBERS: Member[] = [
  { userId: "u-a", email: "a@example.com", accessTier: "advanced", divisions: ["div-a"] },
  { userId: "u-b", email: "b@example.com", accessTier: "advanced", divisions: ["div-b"] },
  { userId: "u-super", email: "super@example.com", accessTier: "super", divisions: [] },
  { userId: "u-none", email: "none@example.com", accessTier: "user", divisions: [] },
  { userId: "u-ab", email: "ab@example.com", accessTier: "user", divisions: ["div-a", "div-b"] },
]

function pending(vendorDivisionId: string | null) {
  pendingFindUniqueOrThrowMock.mockResolvedValue({
    vendorId: "vendor-1",
    facilityId: "fac-1",
    vendorDivisionId,
  })
}

async function decide(decision: "approved" | "rejected" | "revision_requested", reviewNotes: string | null) {
  return notifyVendorOfPendingDecision({
    contractName: "Knee Pricing 2027",
    vendorName: "Stryker",
    facilityName: "Lighthouse Surgical Center",
    pendingId: "pc-1",
    decision,
    reviewNotes,
  })
}

function inAppRecipients(): string[] {
  return createInAppMock.mock.calls.flatMap((c) => (c[0] as { userIds: string[] }).userIds).sort()
}

function emailRecipients(): string[] {
  return sendEmailMock.mock.calls.map((c) => (c[0] as { to: string }).to).sort()
}

beforeEach(() => {
  vi.clearAllMocks()
  state.members = MEMBERS
  state.divisionCount = 2
  requireFacilityMock.mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "fac-user" } })
  vendorFindUniqueMock.mockImplementation(async () => ({
    organization: {
      metadata: null,
      members: state.members.map((m) => ({
        userId: m.userId,
        accessTier: m.accessTier,
        user: { email: m.email },
      })),
    },
  }))
  divisionCountMock.mockImplementation(async () => state.divisionCount)
  divisionMemberFindManyMock.mockImplementation(async (args: { where: { userId: string } }) =>
    (state.members.find((m) => m.userId === args.where.userId)?.divisions ?? []).map((divisionId) => ({
      divisionId,
    })),
  )
  createInAppMock.mockResolvedValue(undefined)
  sendEmailMock.mockResolvedValue({ id: "email-1" })
  renderDecisionMock.mockResolvedValue({ subject: "Decision", html: "<p/>", text: "Decision" })
})

describe("notifyVendorOfPendingDecision — recipients follow submission visibility", () => {
  it("division-A rejection with notes reaches A members and unrestricted members only", async () => {
    pending("div-a")
    const result = await decide("rejected", "Pricing on line 4 is above the GPO tier")

    expect(inAppRecipients()).toEqual(["u-a", "u-ab", "u-super"])
    expect(emailRecipients()).toEqual(["a@example.com", "ab@example.com", "super@example.com"])
    expect(result).toEqual({ sent: 3 })
  })

  it("a division-B-only member gets neither the notification nor the email, and never sees the notes", async () => {
    pending("div-a")
    await decide("rejected", "Confidential review note")

    expect(inAppRecipients()).not.toContain("u-b")
    expect(emailRecipients()).not.toContain("b@example.com")
    const body = (createInAppMock.mock.calls[0]?.[0] as { body: string | null }).body
    expect(body).toBe("Confidential review note")
  })

  it("a member with zero divisions on a divisioned vendor gets only null-division decisions", async () => {
    pending("div-b")
    await decide("revision_requested", null)
    expect(inAppRecipients()).not.toContain("u-none")

    vi.clearAllMocks()
    vendorFindUniqueMock.mockImplementation(async () => ({
      organization: {
        metadata: null,
        members: state.members.map((m) => ({ userId: m.userId, accessTier: m.accessTier, user: { email: m.email } })),
      },
    }))
    sendEmailMock.mockResolvedValue({ id: "email-2" })
    renderDecisionMock.mockResolvedValue({ subject: "Decision", html: "<p/>", text: "Decision" })
    pending(null)
    await decide("approved", null)
    expect(inAppRecipients()).toContain("u-none")
  })

  it("a null-division submission reaches every eligible member", async () => {
    pending(null)
    await decide("approved", "Welcome aboard")

    expect(inAppRecipients()).toEqual(["u-a", "u-ab", "u-b", "u-none", "u-super"])
    expect(emailRecipients()).toEqual([
      "a@example.com",
      "ab@example.com",
      "b@example.com",
      "none@example.com",
      "super@example.com",
    ])
  })

  it("a vendor with no divisions sends to everyone, whatever the submission says", async () => {
    state.divisionCount = 0
    pending("div-a")
    await decide("rejected", null)
    expect(inAppRecipients()).toHaveLength(5)
  })

  it("loads only verified, active users (deactivated and unverified members are excluded in the query)", async () => {
    pending("div-a")
    await decide("approved", null)

    const args = vendorFindUniqueMock.mock.calls[0]?.[0] as {
      where: { id: string }
      select: { organization: { select: { members: { where: unknown } } } }
    }
    expect(args.where).toEqual({ id: "vendor-1" })
    expect(args.select.organization.select.members.where).toEqual({
      user: { emailVerified: true, deactivatedAt: null },
    })
  })

  it("sends nothing and creates no notification when nobody can see the submission", async () => {
    state.members = [MEMBERS[1]]
    pending("div-a")
    const result = await decide("rejected", "notes")
    expect(createInAppMock).not.toHaveBeenCalled()
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(result).toEqual({ sent: 0 })
  })
})

describe("vendorMembersWhoCanSeeSubmission", () => {
  it("uses the same rule for both channels", async () => {
    const visible = await vendorMembersWhoCanSeeSubmission("vendor-1", "div-b")
    expect(visible.map((m) => m.userId).sort()).toEqual(["u-ab", "u-b", "u-super"])
    expect(visible.map((m) => m.email).sort()).toEqual([
      "ab@example.com",
      "b@example.com",
      "super@example.com",
    ])
  })
})

describe("memberCanSeeDivisionItem", () => {
  it("encodes pendingContractDivisionVisibleWhere semantics", () => {
    expect(memberCanSeeDivisionItem(undefined, "div-a")).toBe(true)
    expect(memberCanSeeDivisionItem(["div-b"], null)).toBe(true)
    expect(memberCanSeeDivisionItem([], null)).toBe(true)
    expect(memberCanSeeDivisionItem([], "div-a")).toBe(false)
    expect(memberCanSeeDivisionItem(["div-b"], "div-a")).toBe(false)
    expect(memberCanSeeDivisionItem(["div-a", "div-b"], "div-a")).toBe(true)
  })
})
