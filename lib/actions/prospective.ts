"use server"

import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { skuKeySql } from "@/lib/divisions/visible-pricing-items"
import { requireFacility, requireVendor } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { vendorOwnershipWhere } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { createInAppNotificationsInternal } from "@/lib/notifications/in-app-helper"
import { onlyVendorProposalAlerts } from "@/lib/alerts/vendor-proposal-filter"
import {
  onlyProspectiveProposalRows,
  PROSPECTIVE_PROPOSAL_KIND,
} from "@/lib/prospective/proposal-rows"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { blendConstructsToScenarios } from "@/lib/prospective-analysis/blend-constructs"
import { recommendationForDealScore } from "@/lib/prospective-analysis/deal-score"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import { pendingContractDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import {
  assertVendorArtifactEditable,
  isVendorArtifactEditable,
} from "@/lib/divisions/vendor-artifact-scope"
import { failAction, UserFacingError, type ActionFailure } from "@/lib/action-result"
import { unstable_rethrow } from "next/navigation"
import {
  divisionCategoryKeySet,
  categoryInDivisionScope,
} from "@/lib/divisions/category-scope"
import {
  dealAssumptionsSchema,
  type DealAssumptions,
} from "@/lib/prospective/deal-assumptions"
import { z } from "zod"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { roundToCents } from "@/lib/money/round"

export interface ProposedPricingItem {
  vendorItemNo: string
  description?: string
  proposedPrice: number
  currentPrice?: number
  costBasis?: number
  quantity?: number
}

export interface DealScore {
  overall: number
  financialValue: number
  rebateEfficiency: number
  pricingCompetitiveness: number
  marketShareAlignment: number
  complianceLikelihood: number
  recommendation: "strong_accept" | "accept" | "negotiate" | "reject"
}

export interface ProposalDealScore {
  overall: number
  recommendation: "strong_accept" | "accept" | "negotiate" | "reject"
  scoredAt: string | null
}

export interface FinancialProjection {
  month: number
  label: string
  cumulativeSpend: number
  cumulativeSavings: number
  projectedValue: number
}

export interface ProposalTermSummary {
  termType: string
  name?: string
  targetType?: string
  targetValue?: number
  rebatePercent?: number
  rebateType?: "percent" | "fixed" | "per_unit"
  tiers?: { min: number; max?: number; value: number }[]
}

export interface VendorProposal {
  id: string
  vendorId: string
  name?: string
  facilityIds: string[]
  status: "draft" | "submitted" | "accepted" | "rejected"
  stage: "draft" | "scored" | "analyzed"
  editable: boolean
  sharedReadOnly?: boolean
  itemCount: number
  totalProposedCost: number
  dealScore: ProposalDealScore | null
  createdAt: string
  productCategories?: string[]
  contractLengthMonths?: number
  projectedSpend?: number
  projectedVolume?: number
  marketShareCommitment?: number
  gpoFee?: number
  aiNotes?: string
  terms?: ProposalTermSummary[]
  dealHandoff?: ProposalDealHandoff | null
}

export interface ProposalDealHandoff {
  facilityId: string | null
  currentAnnualSpend: number
  priceChangePct: number
  targetSharePct: number | null
  capitalRevenue: number | null
  constructCount: number
  constructs: {
    productName: string
    category?: string
    current: number
    floor: number
    target: number
    ask: number
    annualVolume: number
    rebatePercent: number
  }[]
}

export interface ProposalFacilityRef {
  id: string
  name: string
}

export interface VendorProposalDetail extends VendorProposal {
  pricingItems: ProposedPricingItem[]
  startDate?: string
  paymentTerms?: string
  termsNotes?: string
  divisions?: string[]
  facilities: ProposalFacilityRef[]
  dealConstructs?: {
    benchmarkId: string | null
    productName: string
    category?: string
    current: number
    floor: number
    target: number
    ask: number
    annualVolume: number
    rebatePercent: number
  }[]
  opportunityScenario?: ProposalOpportunityScenario
  dealAssumptions?: DealAssumptions
}

export interface ProposalOpportunityScenario {
  division: string
  facility: string
  priceChangePct: number
  targetShare: number
  expectedVolumeGrowthPct: number
  fitBand?: "low" | "medium" | "high"
  winProbability?: number
  incrementalRevenue: number
  currentRevenue: number
  targetRevenue: number
  blendedMarketShare?: number
  opportunityScore: number
  savedAt: string
}

const opportunityScenarioSchema = z.object({
  division: z.string(),
  facility: z.string(),
  priceChangePct: z.number(),
  targetShare: z.number(),
  expectedVolumeGrowthPct: z.number(),
  fitBand: z.enum(["low", "medium", "high"]).optional(),
  winProbability: z.number().optional(),
  incrementalRevenue: z.number(),
  currentRevenue: z.number(),
  targetRevenue: z.number(),
  blendedMarketShare: z.number().optional(),
  opportunityScore: z.number(),
  savedAt: z.string(),
})

export interface CogPricingBenchmark {
  skuKey: string
  currentPrice: number
  annualQty: number
}

export async function getCogPricingBenchmarks(input: {
  itemNumbers: string[]
  vendorId?: string | null
}): Promise<CogPricingBenchmark[]> {
  const { facility } = await requireFacility()
  const wanted = new Set(
    input.itemNumbers.map((s) => normalizeSku(s)).filter((s) => s.length > 0),
  )
  if (wanted.size === 0) return []

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()

  const wantedKeys = [...wanted]
  const vendorId = input.vendorId ?? null
  const rows = await prisma.$queryRaw<
    { vendorItemNo: string | null; unitCost: unknown; quantity: number | null }[]
  >`
    SELECT "vendorItemNo", "unitCost", "quantity"
    FROM cog_record
    WHERE "facilityId" = ${facility.id}
      AND "vendorItemNo" IS NOT NULL
      AND "transactionDate" >= ${windowStart}
      AND "transactionDate" <= ${windowEnd}
      AND (${vendorId}::text IS NULL OR "vendorId" = ${vendorId})
      AND ${skuKeySql(Prisma.sql`"vendorItemNo"`)} = ANY(${wantedKeys}::text[])
  `

  const bySku = new Map<string, { cost: number; qty: number }>()
  for (const r of rows) {
    const key = normalizeSku(r.vendorItemNo)
    if (!wanted.has(key)) continue
    const qty = r.quantity ?? 0
    const unit = r.unitCost == null ? null : Number(r.unitCost)
    if (unit == null) continue
    const cur = bySku.get(key) ?? { cost: 0, qty: 0 }
    const w = qty > 0 ? qty : 1
    cur.cost += unit * w
    cur.qty += w
    bySku.set(key, cur)
  }

  return serialize(
    Array.from(bySku.entries()).map(([skuKey, v]) => ({
      skuKey,
      currentPrice: v.qty > 0 ? v.cost / v.qty : 0,
      annualQty: v.qty,
    })),
  )
}

export async function getFinancialProjections(input: {
  contractId: string
  projectionMonths: number
  growthRate?: number
}): Promise<FinancialProjection[]> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { annualValue: true },
  })

  const monthlySpend = Number(contract.annualValue) / 12
  const growthRate = (input.growthRate ?? 2) / 100 / 12
  const projections: FinancialProjection[] = []

  let cumSpend = 0
  let cumSavings = 0

  for (let i = 1; i <= input.projectionMonths; i++) {
    const projected = monthlySpend * (1 + growthRate * i)
    cumSpend += projected
    cumSavings += monthlySpend * growthRate * i
    const d = new Date()
    d.setMonth(d.getMonth() + i)

    projections.push({
      month: i,
      label: d.toISOString().slice(0, 7),
      cumulativeSpend: roundToCents(cumSpend),
      cumulativeSavings: roundToCents(cumSavings),
      projectedValue: roundToCents(projected),
    })
  }

  return serialize(projections)
}

export async function createProposal(input: {
  vendorId: string
  facilityIds: string[]
  name?: string
  pricingItems: ProposedPricingItem[]
  terms: { contractLength: number; startDate: string; paymentTerms?: string; notes?: string }
  productCategories?: string[]
  divisions?: string[]
  projectedSpend?: number
  projectedVolume?: number
  marketShareCommitment?: number
  gpoFee?: number
  aiNotes?: string
  proposalTerms?: ProposalTermSummary[]
  vendorDivisionId?: string | null
}): Promise<VendorProposal | ActionFailure> {
  const { vendor, user } = await requireVendor()
  try {
    await requireCanMutate()
    return await createProposalForVendor(vendor, user.id, input)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[createProposal]", err, "Failed to create the proposal", {
      vendorId: vendor.id,
    })
  }
}

const NO_DIVISION_PROPOSAL_MESSAGE =
  "You are not a member of any division, so you can't create a proposal. Ask an administrator to add you to a division first."

async function createProposalForVendor(
  vendor: { id: string; name: string },
  userId: string,
  input: Parameters<typeof createProposal>[0],
): Promise<VendorProposal> {
  const creatorDivisionIds = await callerVendorDivisionIds(userId, vendor.id)
  if (creatorDivisionIds !== undefined && creatorDivisionIds.length === 0) {
    throw new UserFacingError(NO_DIVISION_PROPOSAL_MESSAGE)
  }
  let stampedDivisionId = creatorDivisionIds?.[0] ?? null
  if (input.vendorDivisionId) {
    const inCallerScope =
      creatorDivisionIds === undefined ||
      creatorDivisionIds.includes(input.vendorDivisionId)
    const division = inCallerScope
      ? await prisma.vendorDivision.findFirst({
          where: { id: input.vendorDivisionId, vendorId: vendor.id },
          select: { id: true },
        })
      : null
    if (!division) throw new UserFacingError("Division not found")
    stampedDivisionId = division.id
  }

  const totalCost = input.pricingItems.reduce(
    (s, p) => s + p.proposedPrice * (p.quantity ?? 1),
    0
  )

  const row = await prisma.pendingContract.create({
    data: {
      vendorId: vendor.id,
      vendorName: vendor.name,
      facilityId: null,
      facilityName: null,
      contractName:
        input.name?.trim() ||
        `Prospective proposal — ${input.pricingItems.length} item${input.pricingItems.length === 1 ? "" : "s"}`,
      status: "draft",
      vendorDivisionId: stampedDivisionId,
      totalValue: totalCost,
      notes: input.aiNotes ?? input.terms.notes ?? null,
      pricingData: JSON.parse(
        JSON.stringify({
          kind: PROSPECTIVE_PROPOSAL_KIND,
          name: input.name?.trim() || undefined,
          facilityIds: input.facilityIds,
          pricingItems: input.pricingItems,
          terms: input.terms,
          totalCost,
          productCategories: input.productCategories,
          divisions: input.divisions,
          projectedSpend: input.projectedSpend,
          projectedVolume: input.projectedVolume,
          marketShareCommitment: input.marketShareCommitment,
          gpoFee: input.gpoFee,
          aiNotes: input.aiNotes,
          proposalTerms: input.proposalTerms,
        }),
      ) as Prisma.InputJsonValue,
    },
  })

  const vendorOrg = await prisma.vendor.findUnique({
    where: { id: vendor.id },
    select: {
      organization: {
        select: {
          members: { select: { user: { select: { id: true } } } },
        },
      },
    },
  })
  const memberUserIds =
    vendorOrg?.organization?.members.map((m) => m.user.id) ?? []
  const targetedFacilityCount = input.facilityIds.filter(
    (id) => id && id !== "none",
  ).length
  if (memberUserIds.length > 0) {
    void createInAppNotificationsInternal({
      userIds: memberUserIds,
      type: "vendor_proposal_created",
      title: `Proposal draft created — ${targetedFacilityCount} ${targetedFacilityCount === 1 ? "facility" : "facilities"} targeted`,
      body: `${input.pricingItems.length} items, $${totalCost.toLocaleString()} total`,
      payload: { proposalId: row.id },
      actionUrl: "/vendor/prospective",
    })
  }

  return serialize({
    id: row.id,
    vendorId: vendor.id,
    name: input.name?.trim() || undefined,
    facilityIds: input.facilityIds,
    status: "draft",
    stage: "draft",
    editable: true,
    itemCount: input.pricingItems.length,
    totalProposedCost: totalCost,
    dealScore: null,
    createdAt: row.submittedAt.toISOString(),
    productCategories: input.productCategories,
    contractLengthMonths: input.terms.contractLength,
    projectedSpend: input.projectedSpend,
    projectedVolume: input.projectedVolume,
    marketShareCommitment: input.marketShareCommitment,
    gpoFee: input.gpoFee,
    aiNotes: input.aiNotes,
    terms: input.proposalTerms,
  })
}

export async function updateProposal(input: {
  proposalId: string
  facilityIds: string[]
  name?: string
  pricingItems: ProposedPricingItem[]
  terms: { contractLength: number; startDate: string; paymentTerms?: string; notes?: string }
  productCategories?: string[]
  divisions?: string[]
  projectedSpend?: number
  projectedVolume?: number
  marketShareCommitment?: number
  gpoFee?: number
  aiNotes?: string
  proposalTerms?: ProposalTermSummary[]
}): Promise<VendorProposal | ActionFailure> {
  const { vendor, user } = await requireVendor()
  try {
    await requireCanMutate()
    return await updateProposalForVendor(vendor.id, user.id, input)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[updateProposal]", err, "Failed to update the proposal", {
      vendorId: vendor.id,
    })
  }
}

async function findVisibleProposalRow(
  vendorId: string,
  proposalId: string,
  divisionIds: string[] | undefined,
) {
  return prisma.pendingContract.findFirst({
    where: {
      AND: [
        { id: proposalId, vendorId },
        onlyProspectiveProposalRows(),
        pendingContractDivisionVisibleWhere(divisionIds),
      ],
    },
    select: { id: true, submittedAt: true, pricingData: true, vendorDivisionId: true },
  })
}

async function findEditableProposalRow(
  vendorId: string,
  proposalId: string,
  divisionIds: string[] | undefined,
) {
  const row = await findVisibleProposalRow(vendorId, proposalId, divisionIds)
  if (!row) throw new UserFacingError("Proposal not found")
  assertVendorArtifactEditable(divisionIds, row.vendorDivisionId)
  return row
}

async function updateProposalForVendor(
  vendorId: string,
  userId: string,
  input: Parameters<typeof updateProposal>[0],
): Promise<VendorProposal> {
  const vendor = { id: vendorId }
  const divisionIds = await callerVendorDivisionIds(userId, vendorId)
  const existingRow = await findEditableProposalRow(vendorId, input.proposalId, divisionIds)
  const existing = (existingRow.pricingData ?? {}) as Record<string, unknown>
  const totalCost = input.pricingItems.reduce(
    (s, p) => s + p.proposedPrice * (p.quantity ?? 1),
    0,
  )
  const merged = {
    ...existing,
    kind: PROSPECTIVE_PROPOSAL_KIND,
    name: input.name?.trim() || undefined,
    facilityIds: input.facilityIds,
    pricingItems: input.pricingItems,
    terms: input.terms,
    totalCost,
    productCategories: input.productCategories,
    divisions: input.divisions,
    projectedSpend: input.projectedSpend,
    projectedVolume: input.projectedVolume,
    marketShareCommitment: input.marketShareCommitment,
    gpoFee: input.gpoFee,
    aiNotes: input.aiNotes,
    proposalTerms: input.proposalTerms,
  }
  // auth-scope-scanner-skip: row authorized via the vendor-scoped findFirst above
  const row = await prisma.pendingContract.update({
    where: { id: existingRow.id },
    data: {
      contractName:
        input.name?.trim() ||
        `Prospective proposal — ${input.pricingItems.length} item${input.pricingItems.length === 1 ? "" : "s"}`,
      totalValue: totalCost,
      notes: input.aiNotes ?? input.terms.notes ?? null,
      pricingData: JSON.parse(JSON.stringify(merged)) as Prisma.InputJsonValue,
    },
  })
  return serialize(payloadToProposal(row.id, vendor.id, row.submittedAt, merged))
}

export async function deleteProposal(id: string): Promise<void | ActionFailure> {
  const { vendor, user } = await requireVendor()
  try {
    await requireCanMutate()
    await deleteProposalForVendor(vendor.id, user.id, id)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[deleteProposal]", err, "Failed to delete the proposal", {
      vendorId: vendor.id,
    })
  }
}

async function deleteProposalForVendor(
  vendorId: string,
  userId: string,
  id: string,
): Promise<void> {
  const vendor = { id: vendorId }
  const divisionIds = await callerVendorDivisionIds(userId, vendorId)
  const pending = await findVisibleProposalRow(vendorId, id, divisionIds)
  if (pending) {
    assertVendorArtifactEditable(divisionIds, pending.vendorDivisionId)
    // auth-scope-scanner-skip: row authorized via vendor-scoped findFirst above
    await prisma.pendingContract.delete({ where: { id: pending.id } })
    return
  }

  const alert =
    divisionIds !== undefined
      ? null
      : await prisma.alert.findFirst({
          where: { id, vendorId: vendor.id, ...onlyVendorProposalAlerts() },
          select: { id: true },
        })

  if (!alert) {
    throw new UserFacingError("Proposal not found")
  }

  // auth-scope-scanner-skip: row authorized via vendor-scoped findFirst above
  await prisma.alert.delete({ where: { id: alert.id } })
}

export interface VendorBenchmarkRow {
  id: string
  productName: string
  itemNumber: string
  category: string
  nationalAvgPrice: number
  percentile25: number
  percentile50: number
  percentile75: number
  minPrice: number
  maxPrice: number
  currentPrice: number
  annualUnits: number
  sampleSize: number
  source: string
  dataDate: string | null
}

export async function getVendorBenchmarks(): Promise<VendorBenchmarkRow[]> {
  const { vendor, user } = await requireVendor()
  const divisionCategoryKeys = await divisionCategoryKeySet(
    await callerVendorDivisionIds(user.id, vendor.id),
  )

  const BENCHMARK_ROW_CAP = 5_000
  const direct = await prisma.productBenchmark.findMany({
    where: { vendorId: vendor.id },
    orderBy: [{ category: "asc" }, { vendorItemNo: "asc" }],
    take: BENCHMARK_ROW_CAP,
  })
  if (direct.length === BENCHMARK_ROW_CAP) {
    console.warn(
      `[getVendorBenchmarks] hit the ${BENCHMARK_ROW_CAP}-row cap for vendor ${vendor.id} — the table is truncated and its row count understates the real set.`,
    )
  }

  const seen = new Set<string>()
  const all = direct.filter((b) => {
    if (!categoryInDivisionScope(b.category, divisionCategoryKeys)) return false
    const k = `${b.vendorItemNo}|${b.source}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })

  return serialize(
    all.map((b) => ({
      id: b.id,
      productName: b.description ?? b.vendorItemNo,
      itemNumber: b.vendorItemNo,
      category: b.category ?? "Uncategorized",
      nationalAvgPrice: Number(b.nationalAvgPrice ?? 0),
      percentile25: Number(b.percentile25 ?? 0),
      percentile50: Number(b.percentile50 ?? 0),
      percentile75: Number(b.percentile75 ?? 0),
      minPrice: Number(b.minPrice ?? 0),
      maxPrice: Number(b.maxPrice ?? 0),
      currentPrice: Number(b.currentPrice ?? 0),
      annualUnits: Number(b.annualUnits ?? 0),
      sampleSize: Number(b.sampleSize ?? 0),
      source: b.source,
      dataDate: b.dataDate ? b.dataDate.toISOString().slice(0, 10) : null,
    })),
  )
}

function withSharedReadOnly<T extends VendorProposal>(proposal: T, isPendingRow = true): T {
  if (!isPendingRow || proposal.editable) return proposal
  return { ...proposal, sharedReadOnly: true }
}

function payloadToProposal(
  id: string,
  vendorId: string,
  createdAt: Date,
  meta: Record<string, unknown>,
  editable = true,
): VendorProposal {
  const terms = meta.terms as
    | { contractLength?: number; notes?: string }
    | undefined
  const rawScore = meta.dealScore as
    | { score?: unknown; scoredAt?: unknown }
    | undefined
  const dealScore: ProposalDealScore | null =
    rawScore && typeof rawScore.score === "number"
      ? {
          overall: Math.round(rawScore.score),
          recommendation: recommendationForDealScore(rawScore.score),
          scoredAt:
            typeof rawScore.scoredAt === "string" ? rawScore.scoredAt : null,
        }
      : null
  const rawConstructs = Array.isArray(meta.dealConstructs)
    ? (meta.dealConstructs as Array<Record<string, unknown>>)
    : []
  let dealHandoff: ProposalDealHandoff | null = null
  if (rawConstructs.length > 0) {
    const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0)
    const blended = blendConstructsToScenarios(
      rawConstructs.map((c) => ({
        current: num(c.current),
        floor: num(c.floor),
        target: num(c.target),
        ask: num(c.ask),
        annualVolume: num(c.annualVolume),
        rebatePercent: num(c.rebatePercent),
      })),
    )
    const totalVol =
      blended.scenarios[0]?.estimatedAnnualVolume ??
      rawConstructs.reduce((s, c) => s + Math.max(0, num(c.annualVolume)), 0)
    const blendedCur = totalVol > 0 ? blended.currentAnnualSpend / totalVol : 0
    const blendedTgt =
      blended.scenarios.find((s) => s.scenarioName === "Target")?.unitPrice ?? 0
    dealHandoff = {
      facilityId:
        (typeof meta.dealFacilityId === "string" && meta.dealFacilityId) ||
        ((meta.facilityIds as string[]) ?? [])[0] ||
        null,
      currentAnnualSpend:
        num(meta.dealCurrentAnnualSpend) || blended.currentAnnualSpend,
      priceChangePct:
        blendedCur > 0 && blendedTgt > 0
          ? (blendedTgt - blendedCur) / blendedCur
          : 0,
      targetSharePct:
        meta.dealTargetSharePct != null
          ? Number(meta.dealTargetSharePct)
          : meta.marketShareCommitment != null
            ? Number(meta.marketShareCommitment)
            : null,
      capitalRevenue:
        meta.dealCapitalRevenue != null
          ? Number(meta.dealCapitalRevenue)
          : null,
      constructCount: rawConstructs.length,
      constructs: rawConstructs.map((c) => ({
        productName: typeof c.productName === "string" ? c.productName : "",
        category: typeof c.category === "string" ? c.category : undefined,
        current: num(c.current),
        floor: num(c.floor),
        target: num(c.target),
        ask: num(c.ask),
        annualVolume: num(c.annualVolume),
        rebatePercent: num(c.rebatePercent),
      })),
    }
  }

  return {
    id,
    vendorId,
    name:
      typeof meta.name === "string" && meta.name.trim()
        ? meta.name.trim()
        : undefined,
    facilityIds: (meta.facilityIds as string[]) ?? [],
    status: "draft" as const,
    stage:
      meta.opportunityScenario != null
        ? ("analyzed" as const)
        : dealScore
          ? ("scored" as const)
          : ("draft" as const),
    editable,
    itemCount: ((meta.pricingItems as unknown[]) ?? []).length,
    totalProposedCost: Number(meta.totalCost ?? 0),
    dealScore,
    createdAt: createdAt.toISOString(),
    productCategories: (meta.productCategories as string[]) ?? undefined,
    contractLengthMonths: terms?.contractLength,
    projectedSpend:
      meta.projectedSpend != null ? Number(meta.projectedSpend) : undefined,
    projectedVolume:
      meta.projectedVolume != null ? Number(meta.projectedVolume) : undefined,
    marketShareCommitment:
      meta.marketShareCommitment != null
        ? Number(meta.marketShareCommitment)
        : undefined,
    gpoFee: meta.gpoFee != null ? Number(meta.gpoFee) : undefined,
    aiNotes:
      (meta.aiNotes as string | undefined) ?? terms?.notes ?? undefined,
    terms: (meta.proposalTerms as ProposalTermSummary[]) ?? undefined,
    dealHandoff,
  }
}

export async function getVendorProposals(
  _vendorId?: string
): Promise<VendorProposal[]> {
  const { vendor, user } = await requireVendor()
  const divisionIds = await callerVendorDivisionIds(user.id, vendor.id)

  const [pendingRows, legacyAlerts] = await Promise.all([
    prisma.pendingContract.findMany({
      where: {
        AND: [
          { vendorId: vendor.id },
          onlyProspectiveProposalRows(),
          pendingContractDivisionVisibleWhere(divisionIds),
        ],
      },
      select: { id: true, submittedAt: true, pricingData: true, vendorDivisionId: true },
      orderBy: { submittedAt: "desc" },
    }),
    divisionIds === undefined
      ? prisma.alert.findMany({
          where: {
            vendorId: vendor.id,
            alertType: "compliance",
            ...onlyVendorProposalAlerts(),
          },
          select: { id: true, createdAt: true, metadata: true },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ])

  const proposals = [
    ...pendingRows.map((p) =>
      withSharedReadOnly(
        payloadToProposal(
          p.id,
          vendor.id,
          p.submittedAt,
          (p.pricingData ?? {}) as Record<string, unknown>,
          isVendorArtifactEditable(divisionIds, p.vendorDivisionId),
        ),
      ),
    ),
    ...legacyAlerts.map((a) =>
      payloadToProposal(
        a.id,
        vendor.id,
        a.createdAt,
        (a.metadata ?? {}) as Record<string, unknown>,
        false,
      ),
    ),
  ].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )

  return serialize(proposals)
}

export async function getVendorProposalDetail(
  id: string,
): Promise<VendorProposalDetail> {
  const { vendor, user } = await requireVendor()
  const divisionIds = await callerVendorDivisionIds(user.id, vendor.id)

  const pending = await findVisibleProposalRow(vendor.id, id, divisionIds)
  const legacy =
    pending || divisionIds !== undefined
      ? null
      : await prisma.alert.findFirst({
          where: { id, vendorId: vendor.id, ...onlyVendorProposalAlerts() },
          select: { id: true, createdAt: true, metadata: true },
        })

  if (!pending && !legacy) throw new Error("Proposal not found")

  const createdAt = pending ? pending.submittedAt : legacy!.createdAt
  const meta = ((pending ? pending.pricingData : legacy!.metadata) ??
    {}) as Record<string, unknown>

  const base = withSharedReadOnly(
    payloadToProposal(
      id,
      vendor.id,
      createdAt,
      meta,
      pending !== null && isVendorArtifactEditable(divisionIds, pending.vendorDivisionId),
    ),
    pending !== null,
  )

  const terms = meta.terms as
    | {
        contractLength?: number
        startDate?: string
        paymentTerms?: string
        notes?: string
      }
    | undefined
  const pricingItems = (meta.pricingItems as ProposedPricingItem[]) ?? []
  const divisions = (meta.divisions as string[] | undefined)?.filter(Boolean)
  const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0)
  const dealConstructs = Array.isArray(meta.dealConstructs)
    ? (meta.dealConstructs as Array<Record<string, unknown>>).map((c) => ({
        benchmarkId: typeof c.benchmarkId === "string" ? c.benchmarkId : null,
        productName: typeof c.productName === "string" ? c.productName : "",
        category: typeof c.category === "string" ? c.category : undefined,
        current: num(c.current),
        floor: num(c.floor),
        target: num(c.target),
        ask: num(c.ask),
        annualVolume: num(c.annualVolume),
        rebatePercent: num(c.rebatePercent),
      }))
    : undefined
  const oppParsed = opportunityScenarioSchema.safeParse(meta.opportunityScenario)
  const opportunityScenario = oppParsed.success ? oppParsed.data : undefined
  const assumptionsParsed = dealAssumptionsSchema.safeParse(
    meta.dealAssumptions,
  )
  const dealAssumptions = assumptionsParsed.success
    ? assumptionsParsed.data
    : undefined

  const realFacilityIds = base.facilityIds.filter((fid) => fid && fid !== "none")
  const facilityRows = realFacilityIds.length
    ? await prisma.facility.findMany({
        where: {
          id: { in: realFacilityIds },
          OR: [
            {
              contracts: {
                some: vendorOwnershipWhere(vendor.id),
              },
            },
            { cogRecords: { some: { vendorId: vendor.id } } },
            { pendingContracts: { some: { vendorId: vendor.id } } },
          ],
        },
        select: { id: true, name: true },
      })
    : []
  const nameById = new Map(facilityRows.map((f) => [f.id, f.name]))
  const facilities: ProposalFacilityRef[] = realFacilityIds.map((fid) => ({
    id: fid,
    name: nameById.get(fid) ?? "Unknown facility",
  }))

  return serialize({
    ...base,
    pricingItems,
    startDate: terms?.startDate,
    paymentTerms: terms?.paymentTerms,
    termsNotes: terms?.notes,
    divisions: divisions && divisions.length ? divisions : undefined,
    facilities,
    dealConstructs: dealConstructs && dealConstructs.length ? dealConstructs : undefined,
    opportunityScenario,
    dealAssumptions,
  })
}

export async function updateProposalOpportunity(input: {
  proposalId: string
  scenario: ProposalOpportunityScenario
}): Promise<void | ActionFailure> {
  const { vendor, user } = await requireVendor()
  try {
    await requireCanMutate()
    await saveProposalOpportunity(vendor.id, user.id, input)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[updateProposalOpportunity]", err, "Failed to save the opportunity", {
      vendorId: vendor.id,
    })
  }
}

async function saveProposalOpportunity(
  vendorId: string,
  userId: string,
  input: Parameters<typeof updateProposalOpportunity>[0],
): Promise<void> {
  const parsed = opportunityScenarioSchema.safeParse(input.scenario)
  if (!parsed.success) throw new UserFacingError("Invalid opportunity scenario")
  const divisionIds = await callerVendorDivisionIds(userId, vendorId)
  const row = await findEditableProposalRow(vendorId, input.proposalId, divisionIds)
  const meta = (row.pricingData ?? {}) as Record<string, unknown>
  // auth-scope-scanner-skip: row authorized via the vendor-scoped findFirst above
  await prisma.pendingContract.update({
    where: { id: row.id },
    data: {
      pricingData: JSON.parse(
        JSON.stringify({ ...meta, opportunityScenario: parsed.data }),
      ) as Prisma.InputJsonValue,
    },
  })
}
