"use server"

import { createHash } from "node:crypto"
import { generateText, Output } from "ai"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { claudeModel } from "@/lib/ai/config"
import { recordClaudeUsage } from "@/lib/ai/record-usage"
import { getRebateOpportunities as getRebateOpportunitiesEngine } from "@/lib/actions/rebate-optimizer-engine"
import {
  rebateInsightSchema,
  rebateInsightsResponseSchema,
  type RebateInsight,
  type RebateInsightsInput,
  type RebateInsightsResponse,
} from "@/lib/ai/rebate-optimizer-schemas"
import { sanitizeRebateInsights } from "@/lib/ai/rebate-optimizer-commentary"

const MODEL_ID = claudeModel.modelId
const CACHE_TTL_MS = 15 * 60 * 1000
const MAX_OUTPUT_TOKENS = 8000
const LAST_N_DAYS = 90

const toCents = (n: number) => Math.round(n * 100) / 100

const SYSTEM_PROMPT = `You are a rebate-optimization advisor for medical facility contract managers.
You will receive:
- opportunities: ranked list of contract tier gaps with projected rebate uplift (currentSpend, nextTierThreshold, additionalRebate, daysRemaining)
- alerts: rule-based tier-threshold alerts (at/approaching/missed/achieved)
- recentSpend: last 90 days of per-vendor COG spend, aggregated by vendorId, across every category and whether or not the purchase is on a contract

Your job: produce 3-6 actionable recommendations ranked by ROI x confidence.
Rules:
- Every recommendation MUST cite at least one contractId from the input opportunities list.
- Your output is commentary beside figures the page already computes. Do not compute, estimate or round any dollar amount, percentage, probability or rate. You may repeat a dollar figure only exactly as it appears in the input; otherwise describe the move in words. Sentences that introduce any other figure are removed before the user sees them. Set impactDollars to null.
- currentSpend is the spend the contract's own rebate terms count in the open period. rebateCategories lists the categories those terms cover (empty means all products). recentSpend covers a different window and every category, so it is normally larger. Never compare recentSpend with a tier threshold, never say a threshold is already exceeded because of it, and never present the difference as missing, unattributed or mismatched spend. You may suggest checking uncategorized purchases, without implying a rebate would follow.
- If uncertain, say so and drop confidence to "low".
- Prefer recommendations that combine portfolio signals (e.g., redirect spend from an over-performing contract to an under-performing one).
- Keep the title under 80 characters. The summary is 1-2 sentences. The rationale is 3-6 sentences.
- Choose actionType from: redirect_spend, accelerate_purchase, negotiate_tier, log_collection, review_compliance.
- Emit a stable kebab-case id for each insight (e.g., "redirect-stryker-to-depuy-q4").
- Rank 1 is the most actionable; rank sequentially with no gaps.

Format: strict JSON matching the provided schema. Do not emit prose outside the JSON.`

export async function getRebateOptimizerInsights(
  facilityId: string,
  opts?: { forceFresh?: boolean },
): Promise<RebateInsightsResponse> {
  const session = await requireFacility()
  if (session.facility.id !== facilityId) {
    throw new Error("Facility mismatch: cannot request insights for another facility")
  }

  const { success } = rateLimit(`ai-insights:${session.user.id}`, 10, 60_000)
  if (!success) {
    throw new Error("Too many requests, try again shortly.")
  }

  const engineResult = await getRebateOpportunitiesEngine()

  const now = new Date()
  const sinceMs = now.getTime() - LAST_N_DAYS * 24 * 60 * 60 * 1000
  const since = new Date(Math.floor(sinceMs / 86_400_000) * 86_400_000)
  const spendRows = await prisma.cOGRecord.groupBy({
    by: ["vendorId"],
    where: {
      facilityId,
      vendorId: { not: null },
      transactionDate: { gte: since, lte: now },
    },
    _sum: { extendedPrice: true },
  })
  const vendorIds = spendRows
    .map((r) => r.vendorId)
    .filter((v): v is string => Boolean(v))
  const vendorsById = new Map<string, string>()
  if (vendorIds.length > 0) {
    const vendors = await prisma.vendor.findMany({
      where: { id: { in: vendorIds } },
      select: { id: true, name: true },
    })
    for (const v of vendors) vendorsById.set(v.id, v.name)
  }
  const recentSpend = spendRows
    .filter((r): r is typeof r & { vendorId: string } => Boolean(r.vendorId))
    .map((r) => ({
      vendorId: r.vendorId,
      vendorName: vendorsById.get(r.vendorId) ?? "Unknown",
      last90DaysSpend: Number(r._sum.extendedPrice ?? 0),
    }))

  const opportunityTerms =
    engineResult.opportunities.length > 0
      ? await prisma.contractTerm.findMany({
          where: {
            contractId: { in: engineResult.opportunities.map((o) => o.contractId) },
            contract: contractsOwnedByFacility(facilityId),
          },
          select: { contractId: true, appliesTo: true, categories: true },
        })
      : []
  const rebateCategoriesFor = (contractId: string): string[] => {
    const terms = opportunityTerms.filter((t) => t.contractId === contractId)
    if (terms.some((t) => t.appliesTo !== "specific_category" || t.categories.length === 0)) {
      return []
    }
    return [...new Set(terms.flatMap((t) => t.categories))].sort()
  }

  const input: RebateInsightsInput = {
    facilityId,
    opportunities: engineResult.opportunities.map((o) => ({
      contractId: o.contractId,
      contractName: o.contractName,
      vendorId: o.vendorId ?? null,
      vendorName: o.vendorName,
      currentSpend: toCents(o.currentSpend),
      currentTierNumber: o.currentTierNumber ?? null,
      nextTierNumber: o.nextTierNumber,
      nextTierThreshold: toCents(o.nextTierThreshold),
      additionalRebate: toCents(o.additionalRebate),
      daysRemaining: o.daysRemaining ?? null,
      rebateCategories: rebateCategoriesFor(o.contractId),
    })),
    alerts: engineResult.rankedAlerts.map((a) => ({
      id: `${a.kind}:${a.contractId}`,
      kind: a.kind,
      title: a.title,
      message: a.message,
      contractId: a.contractId,
      impactDollars: a.valueReference,
    })),
    recentSpend,
  }

  const inputHash = hashInput(bucketForHash(input))

  if (!opts?.forceFresh) {
    const cached = await prisma.rebateInsightCache.findFirst({
      where: {
        facilityId,
        inputHash,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    })
    if (cached) {
      const parsed = rebateInsightsResponseSchema.safeParse(cached.response)
      if (parsed.success) return serialize(sanitizeRebateInsights(parsed.data, input))
    }
  }

  const userMessage = `FACILITY: ${facilityId}
NOW: ${new Date().toISOString()}

INPUT CONTEXT (JSON):
${JSON.stringify(input, null, 2)}

Produce the JSON response exactly matching the schema. Include observations only if there is a portfolio-level note worth surfacing beyond the ranked insights.`

  let response: RebateInsightsResponse
  let rawOutput: unknown
  try {
    const result = await generateText({
      model: claudeModel,
      output: Output.object({ schema: rebateInsightsResponseSchema }),
      system: SYSTEM_PROMPT,
      prompt: userMessage,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      providerOptions: {
        anthropic: {
          cacheControl: { type: "ephemeral" },
        },
      },
    })
    rawOutput = result.output
  } catch (err) {
    console.error("[getRebateOptimizerInsights]", err, {
      facilityId,
    })
    const message = err instanceof Error ? err.message : "Unknown error"
    throw new Error(
      `AI Smart Recommendations generation failed (AI request error): ${message.slice(0, 300)}`,
    )
  }

  const parsed = rebateInsightsResponseSchema.safeParse(rawOutput)
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 3).map((i) => {
      const path = i.path.join(".") || "(root)"
      return `${path}: ${i.message}`
    })
    console.error("[getRebateOptimizerInsights]", parsed.error, {
      facilityId,
    })
    throw new Error(
      `AI Smart Recommendations generation failed (AI returned an invalid payload: ${issues.join("; ")})`,
    )
  }
  response = sanitizeRebateInsights(parsed.data, input)

  try {
    await recordClaudeUsage({
      facilityId,
      userId: session.user.id,
      userName: session.user.name ?? session.user.email ?? "Unknown",
      action: "ai_recommendation",
      description: "Generated rebate optimizer insights",
    })
  } catch (err) {
    console.error("[getRebateOptimizerInsights] usage-record failed", err, {
      facilityId,
      userId: session.user.id,
    })
  }

  // read-only-guard-skip: response cache for a read; no tenant data changes
  await prisma.rebateInsightCache.create({
    data: {
      facilityId,
      inputHash,
      response: response as unknown as object,
      model: MODEL_ID,
      expiresAt: new Date(now.getTime() + CACHE_TTL_MS),
    },
  })

  return serialize(response)
}

export async function flagRebateInsight(input: {
  insightId: string
  snapshot: RebateInsight
}): Promise<{ id: string }> {
  const session = await requireFacility()
  await requireCanMutate()

  const snapshot = rebateInsightSchema.parse(input.snapshot)

  const row = await prisma.rebateInsightFlag.create({
    data: {
      facilityId: session.facility.id,
      insightId: input.insightId,
      title: snapshot.title,
      summary: snapshot.summary,
      snapshot: snapshot as unknown as object,
      flaggedBy: session.user.id,
    },
  })

  return { id: row.id }
}

export interface RebateInsightFlagRow {
  id: string
  insightId: string
  title: string
  summary: string
  snapshot: RebateInsight
  flaggedBy: string
  createdAt: string
}

export async function listRebateInsightFlags(
  facilityId: string,
): Promise<RebateInsightFlagRow[]> {
  const session = await requireFacility()
  if (session.facility.id !== facilityId) {
    throw new Error("Facility mismatch: cannot list flags for another facility")
  }

  const rows = await prisma.rebateInsightFlag.findMany({
    where: { facilityId },
    orderBy: { createdAt: "desc" },
  })

  return rows.map((r) => {
    const parsed = rebateInsightSchema.safeParse(r.snapshot)
    const snapshot: RebateInsight = parsed.success
      ? parsed.data
      : {
          id: r.insightId,
          rank: 1,
          title: r.title,
          summary: r.summary,
          rationale: "",
          impactDollars: null,
          confidence: "low",
          actionType: "review_compliance",
          citedContractIds: [],
        }
    return {
      id: r.id,
      insightId: r.insightId,
      title: r.title,
      summary: r.summary,
      snapshot,
      flaggedBy: r.flaggedBy,
      createdAt: r.createdAt.toISOString(),
    }
  })
}

export async function clearRebateInsightFlag(id: string): Promise<void> {
  const session = await requireFacility()
  await requireCanMutate()
  await prisma.rebateInsightFlag.deleteMany({
    where: {
      id,
      facilityId: session.facility.id,
    },
  })
}

function hashInput(input: RebateInsightsInput): string {
  const canonical = canonicalJson(input)
  return createHash("sha256").update(canonical).digest("hex")
}

function bucketForHash(input: RebateInsightsInput): RebateInsightsInput {
  return {
    ...input,
    opportunities: input.opportunities.map((o) => ({
      ...o,
      daysRemaining: o.daysRemaining == null ? null : Math.floor(o.daysRemaining / 7),
    })),
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
    .join(",")}}`
}
