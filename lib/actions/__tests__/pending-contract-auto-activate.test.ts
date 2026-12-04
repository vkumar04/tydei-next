import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  pendingCreateMock,
  pendingFindUniqueOrThrowMock,
  txPendingUpdateMock,
  facilityFindUniqueMock,
  contractCreateMock,
  contractFindUniqueMock,
  transactionMock,
  requireVendorMock,
  requireCanMutateMock,
  resolveOperatingModeMock,
  canAutoActivateMock,
  notifyFacilityMock,
  notifyVendorDecisionMock,
  recomputeMock,
  revalidatePathMock,
  divisionState,
} = vi.hoisted(() => ({
  divisionState: { ids: undefined as string[] | undefined },
  pendingCreateMock: vi.fn(),
  pendingFindUniqueOrThrowMock: vi.fn(),
  txPendingUpdateMock: vi.fn(),
  facilityFindUniqueMock: vi.fn(),
  contractCreateMock: vi.fn(),
  contractFindUniqueMock: vi.fn(),
  transactionMock: vi.fn(),
  requireVendorMock: vi.fn(),
  requireCanMutateMock: vi.fn(),
  resolveOperatingModeMock: vi.fn(),
  canAutoActivateMock: vi.fn(),
  notifyFacilityMock: vi.fn(),
  notifyVendorDecisionMock: vi.fn(),
  recomputeMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
    divisionScopeWhere: vi.fn(async () => ({})),
    requireVendorDivisionScope: vi.fn(async () => ({
      ...(await auth.requireVendor()),
      divisionIds: divisionState.ids,
    })),
  }
})
vi.mock("@/lib/db", () => ({
  prisma: {
    pendingContract: {
      create: pendingCreateMock,
      findUniqueOrThrow: pendingFindUniqueOrThrowMock,
    },
    facility: { findUnique: facilityFindUniqueMock },
    contract: { findUnique: contractFindUniqueMock },
    $transaction: transactionMock,
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: requireVendorMock,
  requireFacility: vi.fn(),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: requireCanMutateMock,
}))
vi.mock("@/lib/connections/operating-mode", () => ({
  resolveOperatingMode: resolveOperatingModeMock,
  canAutoActivate: canAutoActivateMock,
}))
vi.mock("@/lib/actions/notifications", () => ({
  notifyFacilityOfPendingContract: notifyFacilityMock,
  notifyVendorOfPendingDecision: notifyVendorDecisionMock,
}))
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: recomputeMock,
}))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({
  rematchVendorCogForVendors: vi.fn(async () => []),
}))
vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
  updateTag: vi.fn(),
  revalidateTag: vi.fn(),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))

import * as pendingContractActions from "@/lib/actions/pending-contracts"
import { createPendingContract } from "@/lib/actions/pending-contracts"
import type { CreatePendingContractInput } from "@/lib/validators/pending-contracts"

function payload(
  over: Partial<CreatePendingContractInput> = {},
): CreatePendingContractInput {
  return {
    vendorId: "ven-1",
    vendorName: "Stryker",
    contractName: "Flex Financial",
    contractType: "capital",
    ...over,
  }
}

function pendingRow(over: Record<string, unknown> = {}) {
  return {
    id: "pend-1",
    vendorId: "ven-1",
    vendorName: "Stryker",
    facilityId: null,
    facilityName: null,
    contractName: "Flex Financial",
    contractType: "capital",
    status: "submitted",
    effectiveDate: null,
    expirationDate: null,
    totalValue: null,
    autoRenewal: false,
    terminationNoticeDays: null,
    capitalCost: null,
    downPayment: null,
    interestRate: null,
    termMonths: null,
    paymentCadence: null,
    amortizationShape: null,
    capitalLineItems: null,
    tieInContractId: null,
    division: null,
    terms: [],
    documents: [],
    pricingData: null,
    notes: null,
    contractNumber: null,
    annualValue: null,
    gpoAffiliation: null,
    performancePeriod: null,
    rebatePayPeriod: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  requireVendorMock.mockResolvedValue({
    vendor: { id: "ven-1", name: "Stryker" },
    user: { id: "vendor-user-1" },
  })
  requireCanMutateMock.mockResolvedValue(undefined)
  txPendingUpdateMock.mockResolvedValue({ count: 1 })
  facilityFindUniqueMock.mockResolvedValue({ name: "Lighthouse Surgical Center" })
  contractCreateMock.mockResolvedValue({ id: "contract-1" })
  contractFindUniqueMock.mockResolvedValue({
    id: "contract-1",
    vendorId: "ven-1",
    facilityId: null,
  })
  notifyVendorDecisionMock.mockResolvedValue({ sent: 0 })
  transactionMock.mockImplementation(
    async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $executeRaw: async () => 0,
        contract: { create: contractCreateMock },
        contractDocument: { createMany: vi.fn() },
        productCategory: { findMany: vi.fn().mockResolvedValue([]) },
        contractProductCategory: { createMany: vi.fn() },
        pendingContract: { updateMany: txPendingUpdateMock },
      }),
  )
})

describe("createPendingContract — division stamping", () => {
  it("refuses a multi-division creator who did not pick a division", async () => {
    divisionState.ids = ["div-recon", "div-instr"]
    await expect(createPendingContract(payload({ facilityId: "fac-1" }))).rejects.toThrow(
      /Choose which of your divisions/,
    )
    await expect(
      createPendingContract({ ...payload({ facilityId: "fac-1" }), vendorDivisionId: "div-spine" }),
    ).rejects.toThrow(/not a member/)
    expect(pendingCreateMock).not.toHaveBeenCalled()
    divisionState.ids = undefined
  })

  it("stamps a single-division creator's only division without asking", async () => {
    divisionState.ids = ["div-recon"]
    pendingCreateMock.mockResolvedValue(pendingRow({ vendorDivisionId: "div-recon" }))
    resolveOperatingModeMock.mockResolvedValue({
      mode: "two_way",
      source: "default",
      hasConnectionForFacility: false,
      connectionStatus: null,
    })
    canAutoActivateMock.mockReturnValue(false)
    await createPendingContract(payload({}))
    expect(pendingCreateMock.mock.calls[0][0].data.vendorDivisionId).toBe("div-recon")
    divisionState.ids = undefined
  })

  it("stamps a multi-division creator's chosen division and carries it onto the activated Contract", async () => {
    divisionState.ids = ["div-recon", "div-instr"]
    pendingCreateMock.mockResolvedValue(
      pendingRow({ facilityId: "fac-1", vendorDivisionId: "div-recon" }),
    )
    resolveOperatingModeMock.mockResolvedValue({
      mode: "one_way",
      source: "connection",
      hasConnectionForFacility: true,
      connectionStatus: "accepted",
    })
    canAutoActivateMock.mockReturnValue(true)
    pendingFindUniqueOrThrowMock.mockResolvedValue(
      pendingRow({ facilityId: "fac-1", status: "approved", approvedContractId: "contract-1" }),
    )

    await createPendingContract({ ...payload({ facilityId: "fac-1" }), vendorDivisionId: "div-recon" })

    expect(pendingCreateMock.mock.calls[0][0].data.vendorDivisionId).toBe("div-recon")
    expect(contractCreateMock.mock.calls[0][0].data.vendorDivisionId).toBe("div-recon")
    expect(pendingFindUniqueOrThrowMock).toHaveBeenCalledWith({
      where: {
        id: "pend-1",
        vendorId: "ven-1",
        AND: [
          {
            OR: [
              { vendorDivisionId: null },
              { vendorDivisionId: { in: ["div-recon", "div-instr"] } },
            ],
          },
        ],
      },
    })
    divisionState.ids = undefined
  })

  it("leaves an unrestricted creator's submission and contract division-less", async () => {
    divisionState.ids = undefined
    pendingCreateMock.mockResolvedValue(pendingRow({ facilityId: "fac-1" }))
    resolveOperatingModeMock.mockResolvedValue({
      mode: "one_way",
      source: "connection",
      hasConnectionForFacility: true,
      connectionStatus: "accepted",
    })
    canAutoActivateMock.mockReturnValue(true)
    pendingFindUniqueOrThrowMock.mockResolvedValue(
      pendingRow({ facilityId: "fac-1", status: "approved", approvedContractId: "contract-1" }),
    )

    await createPendingContract(payload({ facilityId: "fac-1" }))

    expect(pendingCreateMock.mock.calls[0][0].data.vendorDivisionId).toBeNull()
    expect(contractCreateMock.mock.calls[0][0].data).not.toHaveProperty("vendorDivisionId")
  })
})

describe("createPendingContract — one_way auto-activation", () => {
  it("materializes immediately for a connected facility, and skips the review email", async () => {
    pendingCreateMock.mockResolvedValue(
      pendingRow({ facilityId: "fac-1", facilityName: "Lighthouse Surgical Center" }),
    )
    resolveOperatingModeMock.mockResolvedValue({
      mode: "one_way",
      source: "connection",
      hasConnectionForFacility: true,
      connectionStatus: "accepted",
    })
    canAutoActivateMock.mockReturnValue(true)
    pendingFindUniqueOrThrowMock.mockResolvedValue(
      pendingRow({
        facilityId: "fac-1",
        status: "approved",
        approvedContractId: "contract-1",
      }),
    )

    const result = await createPendingContract(payload({ facilityId: "fac-1" }))

    expect(resolveOperatingModeMock).toHaveBeenCalledWith({
      vendorId: "ven-1",
      facilityId: "fac-1",
    })
    expect(contractCreateMock).toHaveBeenCalledOnce()
    expect(contractCreateMock.mock.calls[0][0].data).toMatchObject({
      vendorId: "ven-1",
      facilityId: "fac-1",
      status: "active",
    })
    expect(txPendingUpdateMock).toHaveBeenCalledOnce()
    expect(txPendingUpdateMock.mock.calls[0][0]).toMatchObject({
      where: { id: "pend-1", vendorId: "ven-1", status: "submitted" },
      data: {
        status: "approved",
        reviewedBy: "vendor-user-1",
        approvedContractId: "contract-1",
      },
    })
    expect(notifyFacilityMock).not.toHaveBeenCalled()
    expect(pendingFindUniqueOrThrowMock).toHaveBeenCalledWith({
      where: { id: "pend-1", vendorId: "ven-1", AND: [{}] },
    })
    expect((result as { status: string }).status).toBe("approved")
  })

  it("names a user-facing activation failure, such as a tie-in link refusal, and hides an internal one", async () => {
    const { TieInLinkError, TIE_IN_LINK_OTHER_VENDOR_MESSAGE } = await import(
      "@/lib/contracts/tie-in-capital-link"
    )
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    pendingCreateMock.mockResolvedValue(
      pendingRow({ facilityId: "fac-1", facilityName: "Lighthouse Surgical Center" }),
    )
    resolveOperatingModeMock.mockResolvedValue({
      mode: "one_way",
      source: "connection",
      hasConnectionForFacility: true,
      connectionStatus: "accepted",
    })
    canAutoActivateMock.mockReturnValue(true)
    class InternalDbError extends Error {}
    contractCreateMock
      .mockRejectedValueOnce(new TieInLinkError(TIE_IN_LINK_OTHER_VENDOR_MESSAGE))
      .mockRejectedValueOnce(new InternalDbError("connection terminated at 10.0.0.3"))

    await expect(createPendingContract(payload({ facilityId: "fac-1" }))).rejects.toThrow(
      `could not be activated automatically — ${TIE_IN_LINK_OTHER_VENDOR_MESSAGE}.`,
    )
    const internal = createPendingContract(payload({ facilityId: "fac-1" }))
    await expect(internal).rejects.toThrow("could not be activated automatically — unknown error.")
    await expect(internal).rejects.not.toThrow("10.0.0.3")
  })

  it("does NOT auto-activate when canAutoActivate is false — the submit-for-review path is unchanged", async () => {
    pendingCreateMock.mockResolvedValue(
      pendingRow({ facilityId: "fac-victim", facilityName: "Someone Else" }),
    )
    resolveOperatingModeMock.mockResolvedValue({
      mode: "one_way",
      source: "vendorDefault",
      hasConnectionForFacility: false,
      connectionStatus: null,
    })
    canAutoActivateMock.mockReturnValue(false)

    const result = await createPendingContract(
      payload({ facilityId: "fac-victim" }),
    )

    expect(contractCreateMock).not.toHaveBeenCalled()
    expect(transactionMock).not.toHaveBeenCalled()
    expect(txPendingUpdateMock).not.toHaveBeenCalled()
    expect((result as { status: string }).status).toBe("submitted")
    expect(notifyFacilityMock).toHaveBeenCalledWith(
      expect.objectContaining({ facilityId: "fac-victim", pendingId: "pend-1" }),
    )
  })

  it("standalone vendor (no facility): the contract is its OWN, and the facility-scoped recompute is skipped", async () => {
    pendingCreateMock.mockResolvedValue(pendingRow())
    resolveOperatingModeMock.mockResolvedValue({
      mode: "one_way",
      source: "derived",
      hasConnectionForFacility: false,
      connectionStatus: null,
    })
    canAutoActivateMock.mockReturnValue(true)
    pendingFindUniqueOrThrowMock.mockResolvedValue(
      pendingRow({ status: "approved", approvedContractId: "contract-1" }),
    )

    await createPendingContract(payload())

    expect(resolveOperatingModeMock).toHaveBeenCalledWith({
      vendorId: "ven-1",
      facilityId: null,
    })
    expect(contractCreateMock.mock.calls[0][0].data).toMatchObject({
      facilityId: null,
    })
    expect(recomputeMock).not.toHaveBeenCalled()
    const paths = revalidatePathMock.mock.calls.map((c) => c[0] as string)
    expect(paths).toContain("/vendor/contracts")
    expect(paths.some((p) => p.startsWith("/dashboard"))).toBe(false)
    expect(notifyFacilityMock).not.toHaveBeenCalled()
  })

  it("never exports the materializer — in a \"use server\" file that is an ungated RPC", () => {
    expect(Object.keys(pendingContractActions)).not.toContain(
      "materializePending",
    )
  })

  it("read-only members are blocked before anything is written", async () => {
    requireCanMutateMock.mockRejectedValue(new Error("read-only"))

    await expect(createPendingContract(payload())).rejects.toThrow()

    expect(pendingCreateMock).not.toHaveBeenCalled()
    expect(contractCreateMock).not.toHaveBeenCalled()
  })
})
