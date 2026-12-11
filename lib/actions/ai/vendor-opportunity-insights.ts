"use server"

import { generateText, Output } from "ai"
import { requireVendor } from "@/lib/actions/auth"
import { rateLimit } from "@/lib/rate-limit"
import { serialize } from "@/lib/serialize"
import { claudeModel } from "@/lib/ai/config"
import { recordClaudeUsage } from "@/lib/ai/record-usage"
import {
  sanitizeVendorOpportunityInsights,
  vendorOpportunityInsightsSchema,
  type VendorOpportunityInsights,
  type VendorInsightSnapshot,
} from "@/lib/ai/analysis-insight-schemas"

const SYSTEM_PROMPT = `You are a medical-device commercial strategist advising a vendor's sales leadership on a prospective facility conversion. You will receive a deterministic deal-scenario model (price change vs current ASP, target market share, expected volume growth) and its computed outputs (opportunity-fit band, incremental revenue, net unit impact, territory recurring revenue, separated capital/robotic revenue, opportunity score).

Your job is commentary that sits beside the computed figures, never in place of them:
(a) a short read on the Vendor Opportunity Score drivers,
(b) why the deal sits in its opportunity-fit band (Low / Medium / High) and what would move it,
(c) the most likely competitive threat and the single highest-leverage next action,
(d) offer ideas in words, with a rationale.

Rules:
- The deterministic model is the source of truth. Never give a probability, a conversion rate, a risk percentage or any dollar or percent figure that is not in the input. Sentences that introduce one are removed before the user sees them.
- The opportunity-fit band is a model estimate from hand-set weights, not a probability.
- Never name or guess a competing company. Say "the top competitor" or "the incumbent".
- Do not name a specific vendor's products or programs in the offer ideas unless they appear in the input.
- Capital/robotic revenue does NOT carry recurring service that hits the rep's territory number — keep that distinction.
- Format: strict JSON matching the provided schema. No prose outside the JSON.`

export async function generateVendorOpportunityInsights(
  snapshot: VendorInsightSnapshot,
): Promise<VendorOpportunityInsights> {
  const session = await requireVendor()

  const { success } = rateLimit(
    `ai-vendor-opportunity:${session.user.id}`,
    10,
    60_000,
  )
  if (!success) {
    throw new Error("Too many requests, try again shortly.")
  }

  const userMessage = `NOW: ${new Date().toISOString()}

DETERMINISTIC DEAL-SCENARIO SNAPSHOT (JSON — source of truth):
${JSON.stringify(snapshot, null, 2)}

Produce the JSON response exactly matching the schema. Explain the numbers; do not introduce any dollar or percent figure that is not in the snapshot.`

  let rawOutput: unknown
  try {
    const result = await generateText({
      model: claudeModel,
      output: Output.object({ schema: vendorOpportunityInsightsSchema }),
      system: SYSTEM_PROMPT,
      prompt: userMessage,
      maxOutputTokens: 3000,
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" } },
      },
    })
    rawOutput = result.output
  } catch (err) {
    console.error("[generateVendorOpportunityInsights]", err, {
      vendorId: session.vendor.id,
    })
    const message = err instanceof Error ? err.message : "Unknown error"
    throw new Error(
      `Vendor opportunity insights failed (AI request error): ${message.slice(0, 300)}`,
    )
  }

  const parsed = vendorOpportunityInsightsSchema.safeParse(rawOutput)
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 3).map((i) => {
      const path = i.path.join(".") || "(root)"
      return `${path}: ${i.message}`
    })
    console.error("[generateVendorOpportunityInsights]", parsed.error, {
      vendorId: session.vendor.id,
    })
    throw new Error(
      `Vendor opportunity insights failed (AI returned an invalid payload: ${issues.join("; ")})`,
    )
  }

  try {
    await recordClaudeUsage({
      vendorId: session.vendor.id,
      userId: session.user.id,
      userName: session.user.name ?? session.user.email ?? "Unknown",
      action: "ai_recommendation",
      description: "Generated vendor opportunity AI insights",
    })
  } catch (err) {
    console.error("[generateVendorOpportunityInsights] usage-record failed", err, {
      vendorId: session.vendor.id,
      userId: session.user.id,
    })
  }

  return serialize(sanitizeVendorOpportunityInsights(parsed.data, snapshot))
}
