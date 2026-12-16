"use server"

import { createHash } from "node:crypto"
import { generateText, Output } from "ai"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { rateLimit } from "@/lib/rate-limit"
import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { claudeModel } from "@/lib/ai/config"
import { recordClaudeUsage } from "@/lib/ai/record-usage"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { loadContractsAccrualSpend } from "@/lib/contracts/contract-accrual-spend"
import { accrualWindowEnd } from "@/lib/contracts/recompute/accrual-windows"
import { formatRebateMethodLabel } from "@/lib/contracts/rebate-method-label"
import {
  renewalBriefSchema,
  type RenewalBrief,
  type RenewalBriefInput,
} from "@/lib/ai/renewal-brief-schemas"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import { formatTierRebateLabel } from "@/lib/contracts/tier-rebate-label"

const MODEL_ID = claudeModel.modelId
const CACHE_TTL_MS = 60 * 60 * 1000
const MAX_OUTPUT_TOKENS = 12000

const SYSTEM_PROMPT = `You are a contract-renewal advisor for medical facility procurement teams.
You will receive a contract with its terms, tiers, full earned-rebate history, period rollups, the qualifying spend and tier of every evaluation period (tierPeriods), and amendment history.

Your job: produce a 1-page negotiation primer with:
(a) a 2-sentence executive summary,
(b) a performance summary quantifying capture rate + any missed tiers by evaluation period,
(c) 3-6 ranked primary asks each with rationale + quantified impact when derivable,
(d) 2-4 concessions the facility could offer in return.

Rules:
- Every number you emit must be derivable from the input — do not invent numbers. If uncertain, leave quantifiedImpact / estimatedCost null.
- tierPeriods is the only source for spend when it has rows. Never derive spend from a rebate amount. tierAchieved 0 means spend stayed below the first tier, so no rebate was due: that is a missed tier, not a missing record.
- When tierPeriods is empty the contract has no spend tiers (for example volume, carve-out or market-share terms). Then totalSpend is contractSpendToDate, projectedFullSpend extends it to the expiration at its average monthly pace, captureRate is null, missedTiers is empty, and you never describe spend as reaching or missing a tier.
- A period with inProgress true has not been settled: never count it as a missed tier.
- performanceSummary.totalSpend is the sum of qualifyingSpend over the periods of the term with the largest spend (terms can cover the same purchases, so never add terms together). projectedFullSpend is that total extended to the contract's expiration at the average of the settled periods.
- Evaluation and payment frequency are each term's evaluationPeriod and paymentTiming.
- Label a missed tier by its own period: "2025-Q2" for a quarter, "Jun 2023-May 2024" for a year.
- captureRate is earned rebate / maximum-possible rebate (settled periods' qualifyingSpend at the top tier's rate), expressed as a 0-1 fraction.
- Tier rebate units depend on rebateType: rebateValue is a fraction of spend only for percent_of_spend (0.02 = 2%); for every other rebateType it is a dollar amount. Quote a tier's rebate from its rebateLabel, which is already in the right unit.
- Rank primary asks so rank 1 has the highest expected value.
- Keep the executive summary to 2-3 sentences.
- Keep the rationale for each ask to 2-4 sentences with specific historical citations (quarters, tier numbers, dollar figures).

Format: strict JSON matching the provided schema. Do not emit prose outside the JSON.`

export async function generateRenewalBrief(
  contractId: string,
  opts?: { forceFresh?: boolean },
): Promise<RenewalBrief> {
  const session = await requireFacility()

  const { success } = rateLimit(`ai-renewal:${session.user.id}`, 10, 60_000)
  if (!success) {
    throw new Error("Too many requests, try again shortly.")
  }

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, session.facility.id),
    include: {
      vendor: { select: { id: true, name: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      rebates: {
        orderBy: { payPeriodStart: "asc" },
      },
      periods: {
        orderBy: { periodStart: "asc" },
      },
      changeProposals: {
        orderBy: { submittedAt: "asc" },
      },
    },
  })
  if (!contract) {
    throw new Error("Contract not found or not owned by this facility")
  }

  if (contract.terms.length === 0) {
    const now = new Date()
    return serialize<RenewalBrief>({
      contractId: contract.id,
      generatedAt: now.toISOString(),
      executiveSummary:
        "No rebate terms are defined on this contract, so there are no missed tiers or capture-rate history to analyze. Define at least one term (with tiers) before requesting a renewal brief.",
      performanceSummary: {
        termMonths: Math.max(
          0,
          Math.round(
            (contract.expirationDate.getTime() -
              contract.effectiveDate.getTime()) /
              (1000 * 60 * 60 * 24 * 30),
          ),
        ),
        totalSpend: 0,
        projectedFullSpend: 0,
        captureRate: null,
        missedTiers: [],
      },
      primaryAsks: [],
      concessionsOnTable: [],
    })
  }

  const { tierPeriods, contractSpendToDate } = await loadBriefSpend(contract, session.facility.id)

  const input: RenewalBriefInput = {
    contract: {
      id: contract.id,
      name: contract.name,
      contractNumber: displayContractNumber(contract),
      vendorId: contract.vendorId,
      vendorName: contract.vendor.name,
      effectiveDate: contract.effectiveDate.toISOString(),
      expirationDate: contract.expirationDate.toISOString(),
      totalValue: Number(contract.totalValue ?? 0),
      annualValue: Number(contract.annualValue ?? 0),
      autoRenewal: Boolean(contract.autoRenewal),
    },
    terms: contract.terms.map((t) => ({
      id: t.id,
      termName: t.termName,
      termType: String(t.termType),
      baselineType: String(t.baselineType),
      rebateMethod: formatRebateMethodLabel(t.rebateMethod),
      evaluationPeriod: String(t.evaluationPeriod),
      paymentTiming: String(t.paymentTiming),
      categories: t.appliesTo === "specific_category" ? t.categories : [],
      effectiveStart: t.effectiveStart.toISOString(),
      effectiveEnd: t.effectiveEnd.toISOString(),
      spendBaseline:
        t.spendBaseline != null ? Number(t.spendBaseline) : null,
      tiers: t.tiers.map((tier) => ({
        tierNumber: tier.tierNumber,
        tierName: tier.tierName ?? null,
        spendMin: Number(tier.spendMin ?? 0),
        spendMax: tier.spendMax != null ? Number(tier.spendMax) : null,
        rebateType: String(tier.rebateType),
        rebateValue: Number(tier.rebateValue ?? 0),
        rebateLabel: formatTierRebateLabel(
          tier.rebateType,
          Number(tier.rebateValue ?? 0),
        ),
      })),
    })),
    rebateHistory: contract.rebates.map((r) => ({
      id: r.id,
      periodId: r.periodId ?? null,
      rebateEarned: Number(r.rebateEarned ?? 0),
      rebateCollected: Number(r.rebateCollected ?? 0),
      payPeriodStart: r.payPeriodStart.toISOString(),
      payPeriodEnd: r.payPeriodEnd.toISOString(),
      collectionDate: r.collectionDate
        ? r.collectionDate.toISOString()
        : null,
    })),
    periodHistory: contract.periods.map((p) => ({
      id: p.id,
      periodStart: p.periodStart.toISOString(),
      periodEnd: p.periodEnd.toISOString(),
      totalSpend: Number(p.totalSpend ?? 0),
      rebateEarned: Number(p.rebateEarned ?? 0),
      rebateCollected: Number(p.rebateCollected ?? 0),
      tierAchieved: p.tierAchieved ?? null,
    })),
    contractSpendToDate,
    tierPeriods: tierPeriods.map((p) => ({
      termId: p.termId,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      inProgress: p.open,
      qualifyingSpend: p.tierSpend,
      tierAchieved: p.tierAchieved,
    })),
    amendmentHistory: contract.changeProposals.map((cp) => ({
      id: cp.id,
      proposalType: String(cp.proposalType),
      status: String(cp.status),
      submittedAt: cp.submittedAt.toISOString(),
      reviewedAt: cp.reviewedAt ? cp.reviewedAt.toISOString() : null,
      vendorMessage: cp.vendorMessage ?? null,
    })),
  }

  const inputHash = hashInput(input)

  if (!opts?.forceFresh) {
    const cached = await prisma.renewalBriefCache.findFirst({
      where: {
        contractId,
        inputHash,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    })
    if (cached) {
      const parsed = renewalBriefSchema.safeParse(cached.response)
      if (parsed.success) return serialize(parsed.data)
    }
  }

  const userMessage = `CONTRACT_ID: ${contractId}
NOW: ${new Date().toISOString()}

INPUT CONTEXT (JSON):
${JSON.stringify(input, null, 2)}

Produce the JSON response exactly matching the schema. Use rebateHistory and tierPeriods to compute capture rate and missed tiers. Cite specific periods where possible. Do not invent numbers.`

  let response: RenewalBrief
  let rawOutput: unknown
  try {
    const result = await generateText({
      model: claudeModel,
      output: Output.object({ schema: renewalBriefSchema }),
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
    console.error("[generateRenewalBrief]", err, {
      facilityId: session.facility.id,
      contractId,
    })
    const message = err instanceof Error ? err.message : "Unknown error"
    throw new Error(
      `Renewal brief generation failed (AI request error): ${message.slice(0, 300)}`,
    )
  }

  const parsed = renewalBriefSchema.safeParse(rawOutput)
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 3).map((i) => {
      const path = i.path.join(".") || "(root)"
      return `${path}: ${i.message}`
    })
    console.error("[generateRenewalBrief]", parsed.error, {
      facilityId: session.facility.id,
      contractId,
    })
    throw new Error(
      `Renewal brief generation failed (AI returned an invalid payload: ${issues.join("; ")})`,
    )
  }
  response = parsed.data

  try {
    await recordClaudeUsage({
      facilityId: session.facility.id,
      userId: session.user.id,
      userName: session.user.name ?? session.user.email ?? "Unknown",
      action: "ai_recommendation",
      description: `Generated renewal brief for ${contract.name.slice(0, 40)}`,
    })
  } catch (err) {
    console.error("[generateRenewalBrief] usage-record failed", err, {
      facilityId: session.facility.id,
      contractId,
    })
  }

  const now = new Date()
  // read-only-guard-skip: response cache for a read; no tenant data changes
  await prisma.renewalBriefCache.create({
    data: {
      contractId,
      inputHash,
      response: response as unknown as object,
      model: MODEL_ID,
      expiresAt: new Date(now.getTime() + CACHE_TTL_MS),
    },
  })

  return serialize(response)
}

async function loadBriefSpend(
  contract: Parameters<typeof buildAccrualTimelineForContract>[0],
  facilityId: string,
) {
  try {
    const { tierPeriods } = await buildAccrualTimelineForContract(contract, facilityId, {
      spendBasis: "accrual",
    })
    if (tierPeriods.length > 0) return { tierPeriods, contractSpendToDate: null }
    const spend = await loadContractsAccrualSpend([contract], facilityId, {
      from: contract.effectiveDate,
      to: accrualWindowEnd(contract.expirationDate),
    })
    return { tierPeriods, contractSpendToDate: spend.get(contract.id) ?? 0 }
  } catch (err) {
    console.error("[generateRenewalBrief]", err, { facilityId, contractId: contract.id })
    throw new Error("Renewal brief generation failed (contract spend could not be loaded).")
  }
}

function hashInput(input: RenewalBriefInput): string {
  const canonical = canonicalJson(input)
  return createHash("sha256").update(canonical).digest("hex")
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
