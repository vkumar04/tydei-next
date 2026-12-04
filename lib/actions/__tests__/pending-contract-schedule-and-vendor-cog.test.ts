import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  pendingCreate: vi.fn(),
  pendingUpdate: vi.fn(),
  pendingFindFirst: vi.fn(),
  pendingFindUniqueOrThrow: vi.fn(),
  pendingUpdateMany: vi.fn(),
  contractCreate: vi.fn(),
  contractFindUnique: vi.fn(),
  contractFindFirst: vi.fn(),
  contractFindMany: vi.fn(),
  txPendingUpdateMany: vi.fn(),
  requireVendor: vi.fn(),
  requireFacility: vi.fn(),
  requireCanMutate: vi.fn(),
  canAutoActivate: vi.fn(),
  facilityRematch: vi.fn(),
  vendorRematch: vi.fn(),
  accruals: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    ...(await mocks.requireVendor()),
    divisionIds: undefined,
  })),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    pendingContract: {
      create: mocks.pendingCreate,
      update: mocks.pendingUpdate,
      findFirst: mocks.pendingFindFirst,
      findUniqueOrThrow: mocks.pendingFindUniqueOrThrow,
      updateMany: mocks.pendingUpdateMany,
    },
    facility: { findUnique: vi.fn(async () => ({ name: "Lighthouse Surgical Center" })) },
    contract: {
      findUnique: mocks.contractFindUnique,
      findFirst: mocks.contractFindFirst,
      findMany: mocks.contractFindMany,
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const result = await fn({
        $executeRaw: async (strings: TemplateStringsArray) => {
          if (strings.join("?").includes("pg_advisory_xact_lock")) mocks.order.push("lock")
          if (strings.join("?").includes("FOR SHARE")) mocks.order.push("share-lock")
          return 0
        },
        contract: { create: mocks.contractCreate, findFirst: mocks.contractFindFirst },
        contractDocument: { createMany: vi.fn() },
        productCategory: { findMany: vi.fn().mockResolvedValue([]) },
        contractProductCategory: { createMany: vi.fn() },
        pendingContract: {
          updateMany: mocks.txPendingUpdateMany,
          update: mocks.pendingUpdate,
          findFirst: async (args: unknown) => {
            mocks.order.push("read")
            return mocks.pendingFindFirst(args)
          },
        },
      })
      mocks.order.push("commit")
      return result
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: mocks.requireVendor,
  requireFacility: mocks.requireFacility,
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: mocks.requireCanMutate }))
vi.mock("@/lib/connections/operating-mode", () => ({
  resolveOperatingMode: vi.fn(async () => ({ mode: "two_way", source: "connection" })),
  canAutoActivate: mocks.canAutoActivate,
}))
vi.mock("@/lib/actions/notifications", () => ({
  notifyFacilityOfPendingContract: vi.fn(async () => ({ sent: 0 })),
  notifyVendorOfPendingDecision: vi.fn(async () => ({ sent: 0 })),
}))
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: mocks.facilityRematch,
}))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({
  rematchVendorCogForVendors: mocks.vendorRematch,
}))
vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: mocks.accruals,
  accrualRecomputeWarnings: (report: { failures: { step: string; reason: string }[] }) => report.failures,
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
  invalidateVendorAnalytics: vi.fn(async () => {}),
  invalidateFacilityAnalytics: vi.fn(async () => {}),
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))

import {
  approvePendingContract,
  createPendingContract,
  rejectPendingContract,
  requestRevision,
  updatePendingContract,
} from "@/lib/actions/pending-contracts"
import { Prisma } from "@/lib/generated/prisma/client"
import type { CreatePendingContractInput } from "@/lib/validators/pending-contracts"
import {
  applyCapitalItemDrafts,
  capitalItemDraftsFromStored,
} from "@/lib/contracts/pending-capital-items"
import { pendingApprovalCapital } from "@/lib/contracts/pending-extract"
import { TIE_IN_LINK_NOT_FOUND_MESSAGE } from "@/lib/contracts/tie-in-capital-link"

const SUBMITTED_AT = "2026-11-01T00:00:00.000Z"
const MAKO_INSTALLMENTS = [80029, 100000, 120000, 140000, 160000, 183266]
const SHORT_INSTALLMENTS = [...MAKO_INSTALLMENTS.slice(0, 5), 100000]

function capitalItem(amounts: number[], over: Record<string, unknown> = {}) {
  return {
    description: "MAKO",
    contractTotal: 783295,
    initialSales: 0,
    interestRate: 0,
    termMonths: 72,
    paymentType: "variable" as const,
    paymentCadence: "annual" as const,
    customRows: amounts.map((amortizationDue, i) => ({ periodNumber: i + 1, amortizationDue })),
    ...over,
  }
}

function submission(over: Partial<CreatePendingContractInput> = {}): CreatePendingContractInput {
  return {
    vendorId: "ven-1",
    vendorName: "Stryker",
    contractName: "MAKO Flex Financial",
    contractType: "capital",
    facilityId: "fac-1",
    amortizationShape: "custom",
    capitalLineItems: [capitalItem(MAKO_INSTALLMENTS)],
    ...over,
  }
}

function pendingRow(over: Record<string, unknown> = {}) {
  return {
    id: "pend-1",
    vendorId: "ven-1",
    vendorName: "Stryker",
    facilityId: "fac-1",
    facilityName: "Lighthouse Surgical Center",
    contractName: "MAKO Flex Financial",
    contractType: "capital",
    status: "submitted",
    submittedAt: new Date(SUBMITTED_AT),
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
    vendorDivisionId: null,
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
  mocks.order.length = 0
  mocks.requireVendor.mockResolvedValue({
    vendor: { id: "ven-1", name: "Stryker" },
    user: { id: "vendor-user-1" },
  })
  mocks.requireFacility.mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "fac-user-1" } })
  mocks.requireCanMutate.mockResolvedValue(undefined)
  mocks.canAutoActivate.mockReturnValue(false)
  mocks.pendingCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...pendingRow(),
    ...data,
  }))
  mocks.pendingUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...pendingRow(),
    ...data,
  }))
  mocks.pendingFindFirst.mockResolvedValue(null)
  mocks.pendingUpdateMany.mockResolvedValue({ count: 1 })
  mocks.contractCreate.mockResolvedValue({ id: "contract-1" })
  mocks.contractFindUnique.mockResolvedValue({ id: "contract-1", vendorId: "ven-1", facilityId: "fac-1" })
  mocks.txPendingUpdateMany.mockResolvedValue({ count: 1 })
  mocks.facilityRematch.mockImplementation(async () => {
    mocks.order.push("facility-cog")
  })
  mocks.vendorRematch.mockImplementation(async () => {
    mocks.order.push("vendor-cog")
    return []
  })
  mocks.accruals.mockImplementation(async () => {
    mocks.order.push("accruals")
    return { failures: [] }
  })
})

describe("createPendingContract — capital schedule balance", () => {
  it("accepts a stepped schedule that pays off the financed amount", async () => {
    await createPendingContract(submission())
    expect(mocks.pendingCreate).toHaveBeenCalledOnce()
  })

  it("refuses a stepped schedule that leaves a balance, before anything is written", async () => {
    await expect(
      createPendingContract(submission({ capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)] })),
    ).rejects.toThrow(
      /per-period capital amounts were not accepted: The amounts leave \$83,266\.00 .* unpaid after period 6/,
    )
    expect(mocks.pendingCreate).not.toHaveBeenCalled()
  })

  it("names the missing interest rate when the amounts total more than the financed amount", async () => {
    const withInterest = MAKO_INSTALLMENTS.map((a) => a + 10000)
    await expect(
      createPendingContract(submission({ capitalLineItems: [capitalItem(withInterest)] })),
    ).rejects.toThrow(/\$60,000\.00 more than the \$783,295\.00 financed amount by period 6, and no interest rate is set/)
    expect(mocks.pendingCreate).not.toHaveBeenCalled()
  })

  it("refuses a schedule that skips a period or has nothing financed", async () => {
    const gap = capitalItem(MAKO_INSTALLMENTS)
    gap.customRows[5] = { periodNumber: 7, amortizationDue: 183266 }
    await expect(createPendingContract(submission({ capitalLineItems: [gap] }))).rejects.toThrow(
      /skips a period between 1 and 7/,
    )
    await expect(
      createPendingContract(
        submission({ capitalLineItems: [capitalItem(MAKO_INSTALLMENTS, { initialSales: 783295 })] }),
      ),
    ).rejects.toThrow(/need a financed amount above zero/)
    expect(mocks.pendingCreate).not.toHaveBeenCalled()
  })

  it("does not check amounts that will not be used", async () => {
    await createPendingContract(
      submission({ amortizationShape: "symmetrical", capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)] }),
    )
    await createPendingContract(
      submission({
        capitalLineItems: [
          capitalItem(SHORT_INSTALLMENTS),
          capitalItem(SHORT_INSTALLMENTS, { description: "Second" }),
        ],
      }),
    )
    await createPendingContract(submission({ capitalLineItems: undefined, capitalCost: 783295 }))
    expect(mocks.pendingCreate).toHaveBeenCalledTimes(3)
  })
})

describe("updatePendingContract — capital schedule balance", () => {
  it("refuses new per-period amounts that do not pay off the financed amount", async () => {
    await expect(
      updatePendingContract("pend-1", {
        amortizationShape: "custom",
        capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)],
      }),
    ).rejects.toThrow(/per-period capital amounts were not accepted/)
    expect(mocks.pendingFindFirst).not.toHaveBeenCalled()
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()
  })

  it("checks the stored amounts when only the shape is sent, scoped to the caller's vendor", async () => {
    mocks.pendingFindFirst.mockResolvedValue({
      contractType: "capital",
      capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)],
      amortizationShape: "symmetrical",
    })
    await expect(updatePendingContract("pend-1", { amortizationShape: "custom" })).rejects.toThrow(
      /stored on this submission cannot be used: .*unpaid after period 6.*withdraw this submission and resubmit/,
    )
    expect(mocks.pendingFindFirst.mock.calls[0]![0].where).toMatchObject({ id: "pend-1", vendorId: "ven-1" })
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()
  })

  it("checks new amounts against the stored shape", async () => {
    mocks.pendingFindFirst.mockResolvedValue({ contractType: "capital", capitalLineItems: null, amortizationShape: "custom" })
    await expect(
      updatePendingContract("pend-1", { capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)] }),
    ).rejects.toThrow(/per-period capital amounts were not accepted/)
    mocks.pendingFindFirst.mockResolvedValue({ contractType: "capital", capitalLineItems: null, amortizationShape: "symmetrical" })
    await updatePendingContract("pend-1", { capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)] })
    expect(mocks.pendingUpdate).toHaveBeenCalledOnce()
  })

  it("lets the vendor switch a bad stored schedule to an even split, and saves a balanced one", async () => {
    mocks.pendingFindFirst.mockResolvedValue({
      contractType: "capital",
      capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)],
      amortizationShape: "custom",
    })
    await updatePendingContract("pend-1", { amortizationShape: "symmetrical" })
    await updatePendingContract("pend-1", {
      amortizationShape: "custom",
      capitalLineItems: [capitalItem(MAKO_INSTALLMENTS)],
    })
    expect(mocks.pendingUpdate).toHaveBeenCalledTimes(2)
  })

  it("does not block a notes or terms save on a stored schedule the form cannot edit", async () => {
    mocks.pendingFindFirst.mockResolvedValue({
      contractType: "capital",
      capitalLineItems: [capitalItem(SHORT_INSTALLMENTS)],
      amortizationShape: "custom",
    })
    await updatePendingContract("pend-1", { amortizationShape: "custom", notes: "Updated", terms: [] })
    expect(mocks.pendingUpdate).toHaveBeenCalledOnce()
  })

  it("does not read the row when no capital field changes", async () => {
    await updatePendingContract("pend-1", { contractName: "Renamed" })
    expect(mocks.pendingFindFirst).not.toHaveBeenCalled()
    expect(mocks.pendingUpdate).toHaveBeenCalledOnce()
  })
})

function fixedItem(over: Record<string, unknown> = {}) {
  return {
    description: "MAKO",
    itemNumber: null,
    serialNumber: null,
    contractTotal: 500000,
    initialSales: 50000,
    interestRate: 0,
    termMonths: 60,
    paymentType: "fixed" as const,
    paymentCadence: "monthly" as const,
    ...over,
  }
}

function useStoredRow(initial: Record<string, unknown>) {
  const store = { row: pendingRow(initial) as Record<string, unknown> }
  mocks.pendingFindFirst.mockImplementation(async () => store.row)
  mocks.pendingFindUniqueOrThrow.mockImplementation(async () => store.row)
  mocks.pendingUpdate.mockImplementation(
    async ({ where, data }: { where: { status?: { in: string[] } }; data: Record<string, unknown> }) => {
      if (where.status && !where.status.in.includes(String(store.row.status))) {
        throw Object.assign(new Error("No record was found for an update."), { code: "P2025" })
      }
      store.row = { ...store.row, ...data }
      return store.row
    },
  )
  return store
}

function editItems(
  store: { row: Record<string, unknown> },
  edit: (drafts: ReturnType<typeof capitalItemDraftsFromStored>) => void,
) {
  const drafts = capitalItemDraftsFromStored(store.row.capitalLineItems, String(store.row.contractName))
  edit(drafts)
  return applyCapitalItemDrafts(store.row.capitalLineItems, String(store.row.contractName), drafts)
}

function recomputeFailuresOf(result: Awaited<ReturnType<typeof approvePendingContract>>): unknown[] {
  if (!result.ok) throw new Error(`approval was refused: ${result.error}`)
  return result.data.recomputeFailures
}

function approvedCapitalItems(): Array<Record<string, unknown>> {
  return mocks.contractCreate.mock.calls[0]![0].data.capitalLineItems.create
}

function reviewed(row: Record<string, unknown>) {
  return pendingApprovalCapital(row as Parameters<typeof pendingApprovalCapital>[0])
}

describe("pending capital values — one source for the edit form, the review and approval", () => {
  it("approves at 5% after the vendor revises the rate from 0% to 5%", async () => {
    const store = useStoredRow({
      status: "revision_requested",
      capitalCost: 500000,
      downPayment: 50000,
      interestRate: 0,
      termMonths: 60,
      paymentCadence: "monthly",
      amortizationShape: "symmetrical",
      capitalLineItems: [fixedItem()],
    })
    const { items, changed } = editItems(store, (drafts) => {
      drafts[0]!.interestRatePercent = "5"
    })
    expect(changed).toBe(true)
    await updatePendingContract("pend-1", { amortizationShape: "symmetrical", capitalLineItems: items })

    expect(store.row.interestRate).toBe(0.05)
    expect((store.row.capitalLineItems as Array<{ interestRate: number }>)[0]!.interestRate).toBe(0.05)
    expect(mocks.pendingUpdate.mock.calls[0]![0].where).toMatchObject({
      id: "pend-1",
      vendorId: "ven-1",
      status: { in: ["draft", "revision_requested", "rejected"] },
    })

    store.row = { ...store.row, status: "submitted" }
    const shown = reviewed(store.row)
    expect(shown.source).toBe("items")
    expect(shown.items[0]).toMatchObject({ interestRate: 0.05, contractTotal: 500000, initialSales: 50000 })

    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(approvedCapitalItems()).toEqual([
      expect.objectContaining({
        contractTotal: shown.items[0]!.contractTotal,
        initialSales: shown.items[0]!.initialSales,
        interestRate: 0.05,
        termMonths: shown.items[0]!.termMonths,
        paymentCadence: shown.items[0]!.paymentCadence,
      }),
    ])
  })

  it("refuses a top-level capital value that disagrees with the stored items", async () => {
    useStoredRow({
      status: "revision_requested",
      capitalCost: 500000,
      interestRate: 0,
      capitalLineItems: [fixedItem()],
    })
    await expect(
      updatePendingContract("pend-1", { interestRate: 0.05, capitalCost: 500000, amortizationShape: "symmetrical" }),
    ).rejects.toThrow(/^Interest Rate was not saved: .*capital items/)
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()
  })

  it("re-derives drifted columns from the stored items on a save that sends no items", async () => {
    const store = useStoredRow({
      status: "rejected",
      capitalCost: 1,
      interestRate: 0.09,
      termMonths: 12,
      downPayment: 7,
      paymentCadence: "annual",
      capitalLineItems: [fixedItem()],
    })
    await updatePendingContract("pend-1", { amortizationShape: "symmetrical", notes: "n" })
    expect(store.row).toMatchObject({
      capitalCost: 500000,
      downPayment: 50000,
      interestRate: 0,
      termMonths: 60,
      paymentCadence: "monthly",
    })
    expect(mocks.pendingUpdate.mock.calls[0]![0].data).not.toHaveProperty("capitalLineItems")
  })

  it("still writes the top-level columns for a submission with no capital items", async () => {
    const store = useStoredRow({ status: "draft", capitalCost: 100000, interestRate: 0 })
    await updatePendingContract("pend-1", {
      capitalCost: 120000,
      interestRate: 0.05,
      termMonths: 48,
      downPayment: 20000,
      paymentCadence: "quarterly",
      amortizationShape: "symmetrical",
    })
    store.row = { ...store.row, status: "submitted" }
    expect(reviewed(store.row)).toMatchObject({
      source: "columns",
      items: [{ contractTotal: 120000, initialSales: 20000, interestRate: 0.05, termMonths: 48, paymentCadence: "quarterly" }],
    })
    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(approvedCapitalItems()).toEqual([
      expect.objectContaining({ contractTotal: 120000, initialSales: 20000, interestRate: 0.05, termMonths: 48 }),
    ])
  })

  it("edits each item of a multi-item submission and approves every item as shown", async () => {
    const store = useStoredRow({
      status: "revision_requested",
      capitalCost: 800000,
      interestRate: 0,
      amortizationShape: "symmetrical",
      capitalLineItems: [fixedItem(), fixedItem({ description: "Tower", contractTotal: 300000, initialSales: 0 })],
    })
    const { items } = editItems(store, (drafts) => {
      drafts[1]!.interestRatePercent = "4.25"
      drafts[1]!.contractTotal = "320000"
      drafts[1]!.paymentCadence = "quarterly"
    })
    await updatePendingContract("pend-1", { amortizationShape: "symmetrical", capitalLineItems: items })
    expect(store.row).toMatchObject({
      capitalCost: 820000,
      downPayment: 50000,
      interestRate: null,
      termMonths: 60,
      paymentCadence: null,
    })

    store.row = { ...store.row, status: "submitted" }
    const shown = reviewed(store.row)
    expect(shown.contractTotal).toBe(820000)
    expect(shown.items.map((i) => [i.description, i.contractTotal, i.interestRate, i.paymentCadence])).toEqual([
      ["MAKO", 500000, 0, "monthly"],
      ["Tower", 320000, 0.0425, "quarterly"],
    ])

    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(
      approvedCapitalItems().map((i) => [i.description, i.contractTotal, i.interestRate, i.paymentCadence]),
    ).toEqual(shown.items.map((i) => [i.description, i.contractTotal, i.interestRate, i.paymentCadence]))
  })

  it("refuses a changed total or rate on an item whose per-period amounts no longer pay it off", async () => {
    const store = useStoredRow({
      status: "revision_requested",
      capitalCost: 783295,
      interestRate: 0,
      amortizationShape: "custom",
      capitalLineItems: [capitalItem(MAKO_INSTALLMENTS)],
    })
    const total = editItems(store, (drafts) => {
      drafts[0]!.contractTotal = "800000"
    })
    expect(total.items[0]!.customRows).toHaveLength(6)
    await expect(
      updatePendingContract("pend-1", { amortizationShape: "custom", capitalLineItems: total.items }),
    ).rejects.toThrow(/per-period capital amounts were not accepted: The amounts leave \$16,705\.00/)
    const rate = editItems(store, (drafts) => {
      drafts[0]!.interestRatePercent = "5"
    })
    await expect(
      updatePendingContract("pend-1", { capitalLineItems: rate.items }),
    ).rejects.toThrow(/per-period capital amounts were not accepted: .*unpaid after period 6/)
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()
    expect((store.row.capitalLineItems as Array<{ contractTotal: number }>)[0]!.contractTotal).toBe(783295)
  })

  it("accepts a rate that makes stored per-period amounts pay off the financed amount", async () => {
    const store = useStoredRow({
      status: "revision_requested",
      amortizationShape: "custom",
      capitalLineItems: [
        capitalItem([110000, 105000], { contractTotal: 200000, interestRate: 0, termMonths: 24 }),
      ],
    })
    const { items } = editItems(store, (drafts) => {
      drafts[0]!.interestRatePercent = "5"
    })
    await updatePendingContract("pend-1", { amortizationShape: "custom", capitalLineItems: items })
    store.row = { ...store.row, status: "submitted" }
    expect(reviewed(store.row)).toMatchObject({ amortization: "custom", items: [{ interestRate: 0.05 }] })
    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    const created = mocks.contractCreate.mock.calls[0]![0].data
    expect(created.amortizationShape).toBe("custom")
    expect(created.amortizationRows.create).toHaveLength(2)
    expect(created.capitalLineItems.create[0].interestRate).toBe(0.05)
  })

  it("stores columns derived from the items when a submission is created", async () => {
    await createPendingContract(
      submission({
        amortizationShape: "symmetrical",
        capitalLineItems: [fixedItem({ interestRate: 0.03 }), fixedItem({ description: "Tower", interestRate: 0.03 })],
      }),
    )
    expect(mocks.pendingCreate.mock.calls[0]![0].data).toMatchObject({
      capitalCost: 1000000,
      downPayment: 100000,
      interestRate: 0.03,
      termMonths: 60,
      paymentCadence: "monthly",
    })
  })

  it("refuses a new submission whose top-level capital values disagree with its items", async () => {
    await expect(
      createPendingContract(
        submission({
          amortizationShape: "symmetrical",
          capitalCost: 500000,
          interestRate: 0.05,
          capitalLineItems: [fixedItem({ contractTotal: 0, initialSales: 0, interestRate: 0 })],
        }),
      ),
    ).rejects.toThrow(/^Capital Cost, Interest Rate do not match this submission's capital items/)
    expect(mocks.pendingCreate).not.toHaveBeenCalled()
    await createPendingContract(
      submission({
        amortizationShape: "symmetrical",
        capitalCost: 500000,
        interestRate: 0,
        downPayment: 50000,
        termMonths: 60,
        paymentCadence: "monthly",
        capitalLineItems: [fixedItem()],
      }),
    )
    expect(mocks.pendingCreate).toHaveBeenCalledOnce()
  })

  it("clears the capital items and columns when the type leaves capital and tie-in", async () => {
    const store = useStoredRow({
      status: "revision_requested",
      contractType: "capital",
      capitalCost: 500000,
      downPayment: 50000,
      interestRate: 0,
      termMonths: 60,
      paymentCadence: "monthly",
      amortizationShape: "symmetrical",
      capitalLineItems: [fixedItem()],
    })
    await updatePendingContract("pend-1", { contractType: "usage", notes: "now a usage contract" })
    const written = mocks.pendingUpdate.mock.calls[0]![0].data
    expect(written.capitalLineItems).toBe(Prisma.DbNull)
    expect(written).toMatchObject({
      contractType: "usage",
      capitalCost: null,
      downPayment: null,
      interestRate: null,
      termMonths: null,
      paymentCadence: null,
      amortizationShape: null,
    })

    store.row = { ...store.row, capitalLineItems: null, status: "submitted" }
    expect(reviewed(store.row)).toMatchObject({ source: "none", items: [] })
    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(mocks.contractCreate.mock.calls[0]![0].data).not.toHaveProperty("capitalLineItems")
  })

  it("refuses capital items or values on a type that is not capital or tie-in", async () => {
    const REFUSED = /^Capital items and capital values can only be saved on a Capital or Tie-In contract/
    useStoredRow({ status: "draft", contractType: "capital", capitalLineItems: [fixedItem()] })
    await expect(
      updatePendingContract("pend-1", { contractType: "service", capitalLineItems: [fixedItem()] }),
    ).rejects.toThrow(REFUSED)
    await expect(updatePendingContract("pend-1", { contractType: "usage", capitalCost: 1 })).rejects.toThrow(
      REFUSED,
    )
    await expect(
      updatePendingContract("pend-1", { contractType: "usage", amortizationShape: "custom" }),
    ).rejects.toThrow(REFUSED)
    expect(mocks.order).toEqual([])
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()

    await updatePendingContract("pend-1", { contractType: "usage", capitalLineItems: [] })
    expect(mocks.pendingUpdate.mock.calls[0]![0].data.capitalLineItems).toBe(Prisma.DbNull)
  })

  it("refuses capital values when the type is omitted and the stored type is not capital", async () => {
    const REFUSED = /^Capital items and capital values can only be saved on a Capital or Tie-In contract/
    useStoredRow({ status: "draft", contractType: "usage" })
    await expect(updatePendingContract("pend-1", { capitalCost: 500000 })).rejects.toThrow(REFUSED)
    await expect(
      updatePendingContract("pend-1", { capitalLineItems: [fixedItem()] }),
    ).rejects.toThrow(REFUSED)
    await expect(updatePendingContract("pend-1", { paymentCadence: "annual" })).rejects.toThrow(REFUSED)
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()

    await updatePendingContract("pend-1", { notes: "still a usage contract" })
    await updatePendingContract("pend-1", { contractType: "tie_in", capitalCost: 500000 })
    expect(mocks.pendingUpdate).toHaveBeenCalledTimes(2)
    expect(mocks.pendingUpdate.mock.calls[1]![0].data).toMatchObject({
      contractType: "tie_in",
      capitalCost: 500000,
    })
  })

  it("refuses a new submission that carries capital on another type", async () => {
    const REFUSED = /^Capital items and capital values can only be saved on a Capital or Tie-In contract/
    await expect(
      createPendingContract(
        submission({ contractType: "usage", amortizationShape: undefined, capitalLineItems: [fixedItem()] }),
      ),
    ).rejects.toThrow(REFUSED)
    await expect(
      createPendingContract(
        submission({
          contractType: "service",
          amortizationShape: undefined,
          capitalLineItems: undefined,
          capitalCost: 500000,
        }),
      ),
    ).rejects.toThrow(REFUSED)
    expect(mocks.pendingCreate).not.toHaveBeenCalled()

    await createPendingContract(
      submission({ contractType: "usage", amortizationShape: undefined, capitalLineItems: [] }),
    )
    await createPendingContract(submission({ contractType: "tie_in", capitalLineItems: [fixedItem()] , amortizationShape: "symmetrical" }))
    expect(mocks.pendingCreate).toHaveBeenCalledTimes(2)
  })

  it("takes the lock, after the ownership read, when the type leaves capital", async () => {
    useStoredRow({ status: "revision_requested", contractType: "capital", capitalLineItems: [fixedItem()] })
    await updatePendingContract("pend-1", { contractType: "usage" })
    expect(mocks.order).toEqual(["read", "lock", "commit"])
    expect(mocks.pendingFindFirst.mock.calls[0]![0]).toMatchObject({
      where: { id: "pend-1", vendorId: "ven-1" },
      select: { id: true },
    })

    mocks.order.length = 0
    mocks.pendingFindFirst.mockResolvedValue(null)
    await expect(updatePendingContract("pend-9", { contractType: "usage" })).rejects.toThrow(
      /can no longer be edited/,
    )
    expect(mocks.order).toEqual(["read"])
  })

  it("confirms the caller owns the submission before taking the lock", async () => {
    useStoredRow({ status: "revision_requested", capitalLineItems: [fixedItem()] })
    await updatePendingContract("pend-1", { amortizationShape: "symmetrical" })
    expect(mocks.order.slice(0, 3)).toEqual(["read", "lock", "read"])
    expect(mocks.pendingFindFirst.mock.calls[0]![0]).toMatchObject({
      where: { id: "pend-1", vendorId: "ven-1" },
      select: { id: true },
    })

    mocks.order.length = 0
    mocks.pendingFindFirst.mockResolvedValue(null)
    await expect(updatePendingContract("pend-9", { amortizationShape: "symmetrical" })).rejects.toThrow(
      /can no longer be edited/,
    )
    expect(mocks.order).toEqual(["read"])
  })

  it("labels a line variable only when approval stores per-period amounts", async () => {
    const store = useStoredRow({
      amortizationShape: "symmetrical",
      capitalLineItems: [capitalItem(MAKO_INSTALLMENTS)],
    })
    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(approvedCapitalItems()[0]!.paymentType).toBe("fixed")
    expect(mocks.contractCreate.mock.calls[0]![0].data).not.toHaveProperty("amortizationRows")

    mocks.contractCreate.mockClear()
    store.row = { ...store.row, amortizationShape: "custom" }
    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(approvedCapitalItems()[0]!.paymentType).toBe("variable")
    expect(mocks.contractCreate.mock.calls[0]![0].data.amortizationRows.create).toHaveLength(6)
  })

  it("refuses an edit to a submission that is under review or approved", async () => {
    const store = useStoredRow({ status: "submitted", capitalLineItems: [fixedItem()] })
    const { items } = editItems(store, (drafts) => {
      drafts[0]!.interestRatePercent = "5"
    })
    await expect(
      updatePendingContract("pend-1", { amortizationShape: "symmetrical", capitalLineItems: items }),
    ).rejects.toThrow(/can no longer be edited/)
    await expect(updatePendingContract("pend-1", { notes: "late edit" })).rejects.toThrow(
      /can no longer be edited/,
    )
    expect((store.row.capitalLineItems as Array<{ interestRate: number }>)[0]!.interestRate).toBe(0)
  })
})

describe("review decisions — the version the reviewer opened", () => {
  const STALE_RESULT = {
    ok: false,
    error: "This submission changed since you opened it. Reload to review the latest version.",
    code: "stale_review",
  }

  it("refuses to approve a submission that was resubmitted after the dialog opened", async () => {
    const store = useStoredRow({ capitalLineItems: [fixedItem()] })
    const opened = SUBMITTED_AT
    store.row = {
      ...store.row,
      submittedAt: new Date("2026-11-02T09:30:00.000Z"),
      capitalLineItems: [fixedItem({ interestRate: 0.05 })],
    }
    expect(await approvePendingContract("pend-1", undefined, opened)).toEqual(STALE_RESULT)
    expect(mocks.contractCreate).not.toHaveBeenCalled()

    await approvePendingContract("pend-1", undefined, "2026-11-02T09:30:00.000Z")
    expect(approvedCapitalItems()[0]!.interestRate).toBe(0.05)
    expect(mocks.txPendingUpdateMany.mock.calls[0]![0].where).toMatchObject({
      id: "pend-1",
      status: "submitted",
      submittedAt: new Date("2026-11-02T09:30:00.000Z"),
    })
  })

  it("refuses an approval that carries no version or a submission no longer under review", async () => {
    const store = useStoredRow({})
    expect(await approvePendingContract("pend-1", "fac-user-1", undefined as unknown as string)).toEqual(STALE_RESULT)
    expect(await approvePendingContract("pend-1", undefined, "fac-user-1")).toEqual(STALE_RESULT)
    store.row = { ...store.row, status: "revision_requested" }
    expect(await approvePendingContract("pend-1", undefined, SUBMITTED_AT)).toEqual(STALE_RESULT)
    expect(mocks.contractCreate).not.toHaveBeenCalled()
  })

  it("applies the same check to reject and request-revision", async () => {
    const store = useStoredRow({})
    expect(await rejectPendingContract("pend-1", "fac-user-1", "no", "2026-10-31T00:00:00.000Z")).toEqual(STALE_RESULT)
    expect(await requestRevision("pend-1", "fac-user-1", "fix", "2026-10-31T00:00:00.000Z")).toEqual(STALE_RESULT)
    expect(mocks.pendingUpdateMany).not.toHaveBeenCalled()

    expect(await requestRevision("pend-1", "fac-user-1", "fix the rate", SUBMITTED_AT)).toEqual({
      ok: true,
      data: null,
    })
    expect(mocks.pendingUpdateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: "pend-1", facilityId: "fac-1", status: "submitted", submittedAt: new Date(SUBMITTED_AT) },
      data: { status: "revision_requested", reviewNotes: "fix the rate" },
    })

    mocks.pendingUpdateMany.mockResolvedValue({ count: 0 })
    expect(await rejectPendingContract("pend-1", "fac-user-1", "no", SUBMITTED_AT)).toEqual(STALE_RESULT)
    expect(store.row.status).toBe("submitted")
  })
})

describe("approvePendingContract — vendor COG re-match", () => {
  beforeEach(() => {
    mocks.pendingFindUniqueOrThrow.mockResolvedValue(pendingRow())
  })

  it("re-matches the vendor's COG per division after the approval commits", async () => {
    const result = await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(mocks.vendorRematch).toHaveBeenCalledExactlyOnceWith(["ven-1"], {
      action: "materializePending",
      contractId: "contract-1",
    })
    expect(mocks.order).toEqual(["commit", "facility-cog", "vendor-cog", "accruals"])
    expect(recomputeFailuresOf(result)).toEqual([])
  })

  it("returns a vendor COG failure with the accrual failures instead of swallowing it", async () => {
    mocks.vendorRematch.mockResolvedValue([{ step: "vendor-cog-rematch (vendor ven-1)", reason: "timeout" }])
    mocks.accruals.mockResolvedValue({ failures: [{ step: "accrual c-9", reason: "boom" }] })
    const result = await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(recomputeFailuresOf(result)).toEqual([
      { step: "vendor-cog-rematch (vendor ven-1)", reason: "timeout" },
      { step: "accrual c-9", reason: "boom" },
    ])
  })

  it("still re-matches vendor COG and recomputes accruals when the facility re-match throws", async () => {
    mocks.facilityRematch.mockRejectedValue(new Error("statement timeout"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(mocks.vendorRematch).toHaveBeenCalledOnce()
    expect(mocks.accruals).toHaveBeenCalledOnce()
    expect(recomputeFailuresOf(result)).toEqual([
      { step: "facility-cog-rematch (vendor ven-1)", reason: "Failed. Details are in the server log." },
    ])
  })

  it("reports a thrown accrual recompute instead of failing the approval", async () => {
    mocks.accruals.mockRejectedValue(new Error("pool exhausted"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    expect(recomputeFailuresOf(result)).toEqual([
      { step: "accrual-recompute (contract-1)", reason: "Failed. Details are in the server log." },
    ])
  })

  it("does not re-match when the approval transaction fails", async () => {
    mocks.txPendingUpdateMany.mockResolvedValue({ count: 0 })
    expect(await approvePendingContract("pend-1", undefined, SUBMITTED_AT)).toEqual({
      ok: false,
      error: expect.stringMatching(/changed state while it was being approved/),
      code: "stale_review",
    })
    expect(mocks.vendorRematch).not.toHaveBeenCalled()
  })

  it("tells the vendor only that the refresh was incomplete, and logs the details server-side", async () => {
    mocks.canAutoActivate.mockReturnValue(true)
    mocks.pendingFindUniqueOrThrow.mockResolvedValue(pendingRow({ status: "approved" }))
    mocks.vendorRematch.mockResolvedValue([{ step: "vendor-cog-rematch (vendor ven-1)", reason: "timeout" }])
    mocks.accruals.mockResolvedValue({
      failures: [{ step: "accrual-recompute (c-other-division)", reason: "relation facility_secret failed" }],
    })
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await createPendingContract(submission())
    expect(result).toMatchObject({ status: "approved", refreshIncomplete: true })
    expect(result).not.toHaveProperty("recomputeFailures")
    const sent = JSON.stringify(result)
    expect(sent).not.toContain("c-other-division")
    expect(sent).not.toContain("facility_secret")
    expect(sent).not.toContain("timeout")
    expect(sent).not.toContain("rematch")
    expect(JSON.stringify(logged.mock.calls)).toContain("c-other-division")
  })

  it("reports a complete refresh to the vendor when nothing failed", async () => {
    mocks.canAutoActivate.mockReturnValue(true)
    mocks.pendingFindUniqueOrThrow.mockResolvedValue(pendingRow({ status: "approved" }))
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await createPendingContract(submission())
    expect(result).toMatchObject({ refreshIncomplete: false })
    expect(logged).not.toHaveBeenCalled()
  })

  it("re-matches vendor COG for a standalone auto-activated contract with no facility", async () => {
    mocks.canAutoActivate.mockReturnValue(true)
    mocks.contractFindUnique.mockResolvedValue({ id: "contract-1", vendorId: "ven-1", facilityId: null })
    await createPendingContract(submission({ facilityId: undefined }))
    expect(mocks.facilityRematch).not.toHaveBeenCalled()
    expect(mocks.accruals).not.toHaveBeenCalled()
    expect(mocks.vendorRematch).toHaveBeenCalledExactlyOnceWith(["ven-1"], {
      action: "materializePending",
      contractId: "contract-1",
    })
  })
})

describe("tie-in capital link on a submission", () => {
  it("returns a stranded link as a refusal the review dialog can show, and creates nothing", async () => {
    useStoredRow({ contractType: "tie_in", tieInContractId: "cap-gone" })
    mocks.contractFindFirst.mockResolvedValue(null)
    expect(await approvePendingContract("pend-1", undefined, SUBMITTED_AT)).toEqual({
      ok: false,
      error: TIE_IN_LINK_NOT_FOUND_MESSAGE,
      code: "tie_in_link",
    })
    expect(mocks.contractCreate).not.toHaveBeenCalled()
  })

  it("re-checks the link under a share lock as the approval transaction's last statement", async () => {
    useStoredRow({ contractType: "tie_in", tieInContractId: "cap-a" })
    mocks.contractFindFirst.mockResolvedValue({ id: "cap-a", vendorId: "ven-1", contractType: "capital" })
    mocks.order.length = 0
    await approvePendingContract("pend-1", undefined, SUBMITTED_AT)
    const commit = mocks.order.indexOf("commit")
    expect(mocks.order.indexOf("share-lock")).toBe(commit - 1)
    expect(mocks.contractCreate.mock.calls[0]![0].data.tieInCapitalContractId).toBe("cap-a")
  })

  it("refuses the approval when the capital contract was retyped before the write", async () => {
    useStoredRow({ contractType: "tie_in", tieInContractId: "cap-a" })
    mocks.contractFindFirst
      .mockResolvedValueOnce({ id: "cap-a", vendorId: "ven-1", contractType: "capital" })
      .mockResolvedValueOnce({ id: "cap-a", vendorId: "ven-1", contractType: "usage" })
    mocks.order.length = 0
    expect(await approvePendingContract("pend-1", undefined, SUBMITTED_AT)).toMatchObject({
      ok: false,
      code: "tie_in_link",
    })
    expect(mocks.order).toContain("share-lock")
    expect(mocks.order).not.toContain("commit")
  })

  it("returns a link to another vendor's capital contract as a refusal", async () => {
    useStoredRow({ contractType: "tie_in", tieInContractId: "cap-b" })
    mocks.contractFindFirst.mockResolvedValue({ id: "cap-b", vendorId: "ven-2", contractType: "capital" })
    expect(await approvePendingContract("pend-1", undefined, SUBMITTED_AT)).toMatchObject({
      ok: false,
      code: "tie_in_link",
    })
  })

  it.each([null, "", "   "])("lets the vendor clear the reference with %j", async (cleared) => {
    const store = useStoredRow({ status: "revision_requested", contractType: "tie_in", tieInContractId: "cap-gone" })
    await updatePendingContract("pend-1", { tieInContractId: cleared })
    expect(mocks.contractFindMany).not.toHaveBeenCalled()
    expect(store.row.tieInContractId).toBeNull()
  })

  it("leaves the stored reference alone when the save does not send one", async () => {
    const store = useStoredRow({ status: "revision_requested", contractType: "tie_in", tieInContractId: "cap-a" })
    await updatePendingContract("pend-1", { notes: "updated" })
    expect(store.row.tieInContractId).toBe("cap-a")
  })

  it("resolves a new reference case-insensitively against the vendor's capital contracts", async () => {
    const store = useStoredRow({ status: "revision_requested", contractType: "tie_in", tieInContractId: null })
    mocks.contractFindMany.mockResolvedValue([
      { id: "cap-a", contractType: "capital", contractNumber: "CAP-1" },
    ])
    await updatePendingContract("pend-1", { tieInContractId: " cap-1 " })
    expect(store.row.tieInContractId).toBe("cap-a")
  })
})
