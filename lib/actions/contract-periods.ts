"use server"

import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import type {
  Credit,
  Payment,
  Prisma,
  Rebate,
} from "@/lib/generated/prisma/client"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import {
  invalidateContractAnalytics,
  invalidateFacilityAnalytics,
} from "@/lib/actions/analytics/_cache"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  computeSyntheticContractPeriods,
  PERIODS_CONTRACT_SELECT,
  type PeriodsContract,
} from "@/lib/contracts/synthetic-periods"
import {
  MANUAL_ADJUSTMENT_PREFIX,
  isEngineAccrualNotes,
  preserveEngineAccrualPrefix,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  findOverlappingAutoAccruals,
  toRebateOverlapResult,
  type RebateOverlapResult,
} from "@/lib/contracts/recompute/rebate-overlap"

type CreateContractTransactionResult =
  | RebateOverlapResult
  | { kind: "rebate"; row: Rebate }
  | { kind: "payment"; row: Payment }
  | { kind: "credit"; row: Credit }

/**
 * Charles audit pass-4 round-5 NIT: capital schedule cache invalidation.
 * After any rebate mutation we revalidate the contract detail route AND
 * the sibling capital contract's route (if this contract carries a
 * tieInCapitalContractId), so the cross-contract amortization card
 * reflects collections without a hard refresh.
 */
async function revalidateCapitalRoutes(contractId: string): Promise<void> {
  try {
    const c = await prisma.contract.findUnique({
      where: { id: contractId },
      select: { tieInCapitalContractId: true, facilityId: true },
    })
    revalidatePath(`/dashboard/contracts/${contractId}`)
    await invalidateContractAnalytics(contractId)
    if (c?.facilityId) await invalidateFacilityAnalytics(c.facilityId)
    // usage→capital direction: this contract points at a capital
    // sibling whose Capital Amortization card aggregates this row's
    // collected rebates.
    if (c?.tieInCapitalContractId) {
      revalidatePath(`/dashboard/contracts/${c.tieInCapitalContractId}`)
      await invalidateContractAnalytics(c.tieInCapitalContractId)
    }
    // capital→usage direction (Charles audit round-2 facility CONCERN-1):
    // when the mutated row IS the capital contract, sibling usage
    // contracts that point at it may show stale tie-in math too.
    // Best-effort sweep — if there are sibling rows, bust their routes.
    const siblings = await prisma.contract.findMany({
      where: { tieInCapitalContractId: contractId },
      select: { id: true },
    })
    for (const s of siblings) {
      revalidatePath(`/dashboard/contracts/${s.id}`)
      await invalidateContractAnalytics(s.id)
    }
  } catch {
    // best-effort cache hint; never block the mutation on revalidate failure
  }
}

/**
 * Fetch all contract periods for a given contract, ordered by periodStart desc.
 * Used by the Contract Transactions ledger component.
 *
 * Falls back to computing synthetic monthly periods from live COG data
 * when no persisted ContractPeriod rows exist — otherwise a newly-created
 * contract with real COG activity renders a blank Performance tab even
 * though the spend and rebate data are sitting in adjacent tables.
 */
export async function getContractPeriods(contractId: string) {
  const { facility } = await requireFacility()

  // Verify access + pull the contract shape we need for the fallback
  // compute (vendor, effective window, term tiers).
  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: PERIODS_CONTRACT_SELECT,
  })
  return _buildContractPeriods(contract, facility.id)
}

/**
 * Vendor-scoped periods read — 2026-06-09 facility→vendor UI parity ("the
 * UI on vendor side needs to function more like the facility side"). Feeds
 * the vendor Performance tab's Spend by Period / Tier Achievement summary.
 */
export async function getVendorContractPeriods(contractId: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const contract = await prisma.contract.findFirstOrThrow({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: PERIODS_CONTRACT_SELECT,
  })
  if (!contract.facilityId) return serialize([])
  return _buildContractPeriods(contract, contract.facilityId)
}

async function _buildContractPeriods(
  contract: PeriodsContract,
  facilityId: string,
) {
  const persisted = await prisma.contractPeriod.findMany({
    where: { contractId: contract.id },
    orderBy: { periodStart: "desc" },
  })
  if (persisted.length > 0) return serialize(persisted)

  return serialize(await computeSyntheticContractPeriods(contract, facilityId))
}

/**
 * Create a contract transaction.
 *
 * A `rebate` transaction splits into two distinct intents via `rebateKind`:
 *   - `"earned"` (default): the facility is logging an accrual for a closed
 *     period. Writes `rebateEarned=amount, rebateCollected=0, collectionDate=null`
 *     so only the "Rebates Earned" aggregate picks it up.
 *   - `"collected"`: the facility is logging a payment *received* from the
 *     vendor. Charles W1.W-C1: this path UPDATES an existing earned
 *     (un-collected) Rebate row in place — stamping `collectionDate` and
 *     `rebateCollected` onto the same row — instead of creating a second
 *     row. That makes the ledger render as Earned / Collected / Outstanding
 *     per period on a single line. If `rebateId` is provided the caller
 *     has picked which earned row this collection pays down; otherwise we
 *     auto-match the oldest earned row on this contract that has
 *     `rebateEarned > 0 AND collectionDate IS NULL`. If no earned row is
 *     found, we fall back to creating a pure-collection row
 *     (`rebateEarned=0`) so out-of-band payments still land in the ledger
 *     (e.g. a rebate check the user didn't see accrue yet).
 *
 * Manual rebates never carry the `[auto-accrual]` notes prefix — that prefix
 * is reserved for rows emitted by `recomputeAccrualForContract`.
 *
 * Credits and payments continue to be stored on `ContractPeriod` since
 * those don't flow through the Rebate aggregations.
 */
export async function createContractTransaction(input: {
  contractId: string
  type: "rebate" | "credit" | "payment"
  amount: number
  description: string
  date: string
  // For type=rebate, disambiguate accrual (earned) vs payment-in (collected).
  // Ignored for credit/payment. Defaults to "earned" to preserve the pre-R5.34
  // call-site semantics for callers that haven't been updated.
  rebateKind?: "earned" | "collected"
  // Optional unit count for per-unit / per-procedure rebate terms. Persisted
  // into the Rebate row's `notes` as a "Qty: N" suffix so the facility can
  // audit the basis of the entry without a schema migration. Only applies
  // when type === "rebate" && rebateKind === "earned"; ignored otherwise.
  quantity?: number
  // Charles W1.W-C1: when rebateKind === "collected", the user may have
  // picked a specific earned Rebate row from the "Log Collected Rebate"
  // dialog's period dropdown. If set, we update THAT row in place. If
  // omitted we auto-match the oldest earned-uncollected row on the
  // contract. Ignored for all other code paths.
  rebateId?: string
  confirmOverlap?: boolean
}): Promise<CreateContractTransactionResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })

  const txnDate = new Date(input.date)

  if (input.type === "rebate") {
    const kind: "earned" | "collected" = input.rebateKind ?? "earned"
    // Quantity only makes sense for an earned-accrual row where unit counts
    // drive per-unit / per-procedure tier math. Collection rows record money
    // received and don't carry a unit basis.
    const qty =
      kind === "earned" &&
      typeof input.quantity === "number" &&
      Number.isFinite(input.quantity) &&
      input.quantity > 0
        ? input.quantity
        : null
    const descriptionForNotes = input.description.trim().length > 0
      ? input.description
      : kind === "collected"
        ? `Collected payment: $${input.amount.toLocaleString()} received ${txnDate.toDateString()}`
        : `Rebate earned (manual): $${input.amount.toLocaleString()}`
    const notes =
      qty != null ? `${descriptionForNotes} (Qty: ${qty})` : descriptionForNotes

    // ── Charles W1.W-C1: collection → update existing earned row in place.
    //
    // Logging a collection against an earned period must NOT create a
    // parallel row; it should stamp `collectionDate` + `rebateCollected`
    // on the SAME row so the ledger can render Earned / Collected /
    // Outstanding on a single line per period. If the caller passed a
    // specific rebateId from the period dropdown, we update that row;
    // otherwise we auto-match the oldest earned-uncollected row on this
    // contract so the most-delinquent period pays down first. Only when
    // no earned row is available do we fall back to the R5.34 pure-
    // collection row (`rebateEarned=0`).
    if (kind === "collected") {
      // Auto-match priority (when caller didn't pick a specific period):
      //   1. Period whose window contains the collection date — this is
      //      the user's actual intent in 99% of cases. Logging a collection
      //      for "Mar 30, 2026" belongs in the Q1 2026 period, not the
      //      oldest-outstanding Q1 2024 row (prior behavior — bug reported
      //      by Charles 2026-04-23).
      //   2. Oldest earned-uncollected row on the contract — fallback for
      //      out-of-window collections (e.g. paid very late).
      const rebateSelect = {
        id: true,
        rebateEarned: true,
        rebateCollected: true,
        collectionDate: true,
        notes: true,
      } as const
      // Charles 2026-04-24: only match against rows whose window contains
      // the collection date. The prior "oldest-unpaid" fallback caused a
      // March 31 2026 collection to silently bind to a 2024 row when the
      // current quarter's accrual hadn't been materialized yet. If no
      // windowed row exists, fall through to the orphan-row creation
      // path below (which is clearly labeled `[out-of-band]`) rather
      // than attaching the collection to an unrelated period.
      // Bug #2: a $57k collection on May 5, 2026 for a contract whose
      // newest accrued period is Q4 2025 has no in-window match — the prior
      // logic then orphan-rowed the collection (rebateEarned=0,
      // [out-of-band]…) so the ledger never reconciled and the open Q1-Q4
      // 2025 periods stayed Outstanding forever. The dropdown label
      // ("Auto-match oldest uncollected earned period") describes a real
      // two-step rule:
      //   1. Prefer the period whose window contains the collection date.
      //   2. Otherwise fall back to the OLDEST uncollected earned period.
      // Only fully orphan-row the collection when there are no earned
      // uncollected rows on the contract at all.
      const collected = await prisma.$transaction(async (tx) => {
        const matchInWindow = async () =>
          tx.rebate.findFirst({
            where: {
              contractId: input.contractId,
              collectionDate: null,
              rebateEarned: { gt: 0 },
              payPeriodStart: { lte: txnDate },
              payPeriodEnd: { gte: txnDate },
            },
            orderBy: { payPeriodEnd: "asc" },
            select: rebateSelect,
          })
        const matchOldestUncollected = async () =>
          tx.rebate.findFirst({
            where: {
              contractId: input.contractId,
              collectionDate: null,
              rebateEarned: { gt: 0 },
            },
            orderBy: { payPeriodEnd: "asc" },
            select: rebateSelect,
          })
        const target = input.rebateId
          ? await tx.rebate.findFirst({
              where: { id: input.rebateId, contractId: input.contractId },
              select: rebateSelect,
            })
          : ((await matchInWindow()) ?? (await matchOldestUncollected()))

        if (target) {
          const priorCollected = Number(target.rebateCollected ?? 0)
          const nextCollected = priorCollected + input.amount
          const mergedNotes = [
            target.notes ?? "",
            `Collected ${txnDate.toDateString()}: ${descriptionForNotes}`,
          ]
            .filter((s) => s.length > 0)
            .join(" — ")
          return tx.rebate.update({
            where: { id: target.id, contractId: input.contractId },
            data: {
              rebateCollected: nextCollected,
              collectionDate: txnDate,
              notes: mergedNotes,
            },
          })
        }
        return tx.rebate.create({
          data: {
            contractId: input.contractId,
            facilityId: facility.id,
            rebateEarned: 0,
            rebateCollected: input.amount,
            payPeriodStart: txnDate,
            payPeriodEnd: txnDate,
            collectionDate: txnDate,
            notes: `[out-of-band] ${descriptionForNotes}`,
          },
        })
      })
      await revalidateCapitalRoutes(input.contractId)
      return serialize({ kind: "rebate" as const, row: collected })
    }

    const earned = await prisma.$transaction(
      async (tx): Promise<RebateOverlapResult | { kind: "rebate"; row: Rebate }> => {
        const overlaps = await findOverlappingAutoAccruals(
          tx,
          input.contractId,
          txnDate,
        )
        if (overlaps.length > 0 && input.confirmOverlap !== true) {
          return toRebateOverlapResult(overlaps)
        }
        const row = await tx.rebate.create({
          data: {
            contractId: input.contractId,
            facilityId: facility.id,
            rebateEarned: input.amount,
            rebateCollected: 0,
            payPeriodStart: txnDate,
            payPeriodEnd: txnDate,
            collectionDate: null,
            notes:
              overlaps.length > 0 ? `${MANUAL_ADJUSTMENT_PREFIX} ${notes}` : notes,
          },
        })
        return { kind: "rebate", row }
      },
    )
    if (earned.kind === "overlap") return earned
    await revalidateCapitalRoutes(input.contractId)
    return serialize(earned)
  }

  // Charles 2026-06-20 ("credit not recording against the balance"):
  // credits and payments now go to their DEDICATED tables (Credit /
  // Payment) — the `contract.payments` / `contract.creditEntries` relations
  // the capital balance reads and the ledger surfaces. Previously they were
  // written to ContractPeriod.paymentActual, which the ledger (Rebate table)
  // never read and the capital balance ignored, so a logged credit was
  // invisible AND paid nothing down. Storing here also preserves the user's
  // description + the credit-vs-payment distinction (ContractPeriod had no
  // field for either).
  if (input.type === "payment") {
    const payment = await prisma.payment.create({
      data: {
        contractId: input.contractId,
        facilityId: facility.id,
        paymentDate: txnDate,
        paymentAmount: input.amount,
        paymentType: "manual",
        notes: input.description,
        createdById: user.id,
      },
    })
    await revalidateCapitalRoutes(input.contractId)
    return serialize({ kind: "payment" as const, row: payment })
  }

  const credit = await prisma.credit.create({
    data: {
      contractId: input.contractId,
      facilityId: facility.id,
      creditDate: txnDate,
      creditAmount: input.amount,
      creditReason: input.description,
      notes: input.description,
      createdById: user.id,
    },
  })
  await revalidateCapitalRoutes(input.contractId)
  return serialize({ kind: "credit" as const, row: credit })
}

// ─── Rebate rows per contract ───────────────────────────────────
//
// Returns the underlying Rebate rows for a contract so the UI can
// surface what the user has actually logged. Aggregation rules live
// in getContract (see lib/actions/contracts.ts); this endpoint is
// the row-level companion used by the Transactions ledger.
export interface LedgerCreditPayment {
  id: string
  kind: "credit" | "payment"
  date: string
  amount: number
  notes: string | null
}

/**
 * Logged credits + payments for a contract (the dedicated Credit / Payment
 * tables). Surfaced in the Transaction Ledger so a logged "Log Credit /
 * Payment" entry is visibly recorded (Charles 2026-06-20). These are
 * separate from the Rebate-table ledger rows.
 */
export async function getContractCreditsAndPayments(
  contractId: string,
): Promise<LedgerCreditPayment[]> {
  const { facility } = await requireFacility()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  const [payments, credits] = await Promise.all([
    prisma.payment.findMany({
      where: { contractId },
      select: { id: true, paymentDate: true, paymentAmount: true, notes: true },
      orderBy: { paymentDate: "desc" },
    }),
    prisma.credit.findMany({
      where: { contractId },
      select: {
        id: true,
        creditDate: true,
        creditAmount: true,
        creditReason: true,
        notes: true,
      },
      orderBy: { creditDate: "desc" },
    }),
  ])
  const rows: LedgerCreditPayment[] = [
    ...payments.map((p) => ({
      id: p.id,
      kind: "payment" as const,
      date: p.paymentDate.toISOString(),
      amount: Number(p.paymentAmount),
      notes: p.notes,
    })),
    ...credits.map((c) => ({
      id: c.id,
      kind: "credit" as const,
      date: c.creditDate.toISOString(),
      amount: Number(c.creditAmount),
      notes: c.notes ?? c.creditReason,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date))
  return serialize(rows)
}

export async function getContractRebates(contractId: string) {
  const { facility } = await requireFacility()

  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })

  // Charles W1.Q — ledger shows only closed periods; future-dated
  // accruals (e.g. from seed data or speculative recompute) are hidden.
  // Matches AGENTS.md doctrine: earned = payPeriodEnd <= today. If this
  // filter reduces visible rows to 0 when the contract HAS future-dated
  // rows, the empty state (W1.P) explains: "no earned rebates yet —
  // click Recompute."
  const today = new Date()
  const rows = await prisma.rebate.findMany({
    where: {
      contractId,
      payPeriodEnd: { lte: today },
    },
    orderBy: { payPeriodEnd: "desc" },
    select: {
      id: true,
      rebateEarned: true,
      rebateCollected: true,
      payPeriodStart: true,
      payPeriodEnd: true,
      collectionDate: true,
      notes: true,
      createdAt: true,
    },
  })

  return serialize(rows)
}

// ─── Edit / delete a ledger row (Charles W1.X-A) ────────────────
//
// Users had no way to correct a logged collection — wrong amount,
// wrong date — short of hand-editing the DB. `updateContractTransaction`
// is scoped via the same `requireFacility` + `contractOwnershipWhere`
// guard as `createContractTransaction`, and only mutates the whitelisted
// collection fields.
//
// Charles 2026-04-24 (Bug 13): `rebateEarned` is editable on MANUALLY
// entered rows (notes does NOT contain `[auto-accrual]`), so a typo in
// a hand-logged earned amount can be corrected without a DB edit.
// Engine-generated rows remain locked — the AGENTS.md "rebates are
// never auto-computed for display" rule applies only to the engine's
// output; rows the user typed themselves are theirs to fix. Passing
// `collectionDate: null` is the explicit "uncollect" path.
interface UpdateContractTransactionInput {
  id: string
  contractId: string
  rebateEarned?: number
  rebateCollected?: number
  collectionDate?: string | null // explicit null = uncollect
  quantity?: number | null
  notes?: string
}

export async function updateContractTransaction(
  input: UpdateContractTransactionInput,
): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  // Ownership guard: the contract must belong to this facility.
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  // Charles audit deferred-fix: scope the rebate lookup by both id
  // AND contractId via findFirstOrThrow so cross-tenant existence
  // probing is removed at the boundary.
  const rebate = await prisma.rebate.findFirstOrThrow({
    where: { id: input.id, contractId: input.contractId },
    select: { contractId: true, notes: true },
  })

  const data: Prisma.RebateUpdateInput = {}
  if (input.rebateCollected !== undefined) {
    data.rebateCollected = input.rebateCollected
  }
  if (input.rebateEarned !== undefined) {
    // Engine-lock: auto-accrual rows carry the `[auto-accrual]` marker in
    // notes and must not have their earned amount mutated by hand — the
    // next recompute would just overwrite it anyway.
    if (isEngineAccrualNotes(rebate.notes)) {
      throw new Error(
        "Earned amount on auto-accrual rows is engine-owned. Edit the term's tiers or click Recompute instead.",
      )
    }
    if (input.rebateEarned < 0) {
      throw new Error("Earned amount cannot be negative")
    }
    data.rebateEarned = input.rebateEarned
  }
  if (input.collectionDate !== undefined) {
    data.collectionDate =
      input.collectionDate === null ? null : new Date(input.collectionDate)
  }
  if (input.notes !== undefined) {
    data.notes = preserveEngineAccrualPrefix(rebate.notes, input.notes)
  }
  // `quantity` is not a first-class Rebate column — the existing
  // create path folds it into `notes` as a "(Qty: N)" suffix. We
  // accept it on the input for API symmetry but don't persist it
  // separately; callers that want to edit the quantity should do so
  // via the `notes` field.

  await prisma.rebate.update({ where: { id: input.id }, data })
  await revalidateCapitalRoutes(input.contractId)
}

// `deleteContractTransaction` removes a user-logged Rebate row.
// Engine-generated accrual rows (notes contains `[auto-accrual]`) are
// refused — users should clear the collection via updateContractTransaction
// with `collectionDate: null`, or re-run Recompute Earned Rebates which
// will overwrite stale auto-accrual rows deterministically.
export async function deleteContractTransaction(input: {
  id: string
  contractId: string
}): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  // Charles audit deferred-fix: scoped lookup removes the existence
  // oracle.
  const rebate = await prisma.rebate.findFirstOrThrow({
    where: { id: input.id, contractId: input.contractId },
    select: { contractId: true, notes: true },
  })
  if (isEngineAccrualNotes(rebate.notes)) {
    throw new Error(
      "Cannot delete an auto-accrual row. Uncollect instead, or run Recompute Earned Rebates.",
    )
  }
  await prisma.rebate.delete({
    where: { id: input.id, contractId: input.contractId },
  })
  await revalidateCapitalRoutes(input.contractId)
}
