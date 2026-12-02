import { formatCompactCurrency, formatPercent } from "@/lib/formatting"
import type { OpportunityEngineResult } from "./opportunity-engine"

const pct = (fraction: number) => formatPercent(fraction * 100)
const usd = (n: number) => formatCompactCurrency(n, { kDecimals: 1 })

export interface NarrativeScenario {
  division: string
  facility: string
  priceChangePct: number
  targetShare: number
  expectedVolumeGrowthPct: number
}

export interface NarrativeScore {
  overall: number
  winProbability: {
    probability: number
    riskLevel: string
    recommendedAction: string
  }
  recommendedOffer: { targetConversionPct: number; items: string[] }
}

export interface NarrativeFacilitySnapshot {
  facilityName: string
  currentVendorSpend: number
  netRevenue: number
  ebitda: number
  ebitdaMarginPct: number
  dcf: number
  revenueMode: "actuals" | "manual"
}

export interface NarrativeConstruct {
  productName: string
  current: number
  target: number
  annualVolume: number
  rebatePercent: number
}

export interface OpportunityNarrativeInput {
  scenario: NarrativeScenario
  engine: Pick<
    OpportunityEngineResult,
    | "winProbability"
    | "currentRevenue"
    | "targetRevenue"
    | "incrementalRevenue"
    | "blendedMarketShare"
    | "territoryRecurringRevenue"
    | "capitalRoboticRevenue"
  >
  score: NarrativeScore
  facility?: NarrativeFacilitySnapshot | null
  constructs?: NarrativeConstruct[] | null
}

export function buildOpportunityNarrative(
  input: OpportunityNarrativeInput,
): string[] {
  const { scenario, engine, score, facility, constructs } = input
  const paragraphs: string[] = []

  const priceMove =
    scenario.priceChangePct < 0
      ? `a ${pct(-scenario.priceChangePct)} price cut`
      : scenario.priceChangePct > 0
        ? `a ${pct(scenario.priceChangePct)} price increase`
        : "flat pricing"
  paragraphs.push(
    `${scenario.division} is pitching ${scenario.facility} with ${priceMove} vs current ASP, ` +
      `targeting ${pct(scenario.targetShare)} market share on ` +
      `${pct(scenario.expectedVolumeGrowthPct)} expected volume growth.`,
  )

  if (facility) {
    const revenueBasis =
      facility.revenueMode === "actuals"
        ? "from case-costing actuals"
        : "a manual assumption"
    paragraphs.push(
      `${facility.facilityName} runs ${usd(facility.netRevenue)} of net revenue (${revenueBasis}) ` +
        `against ${usd(facility.currentVendorSpend)} of current vendor spend, producing ` +
        `${usd(facility.ebitda)} of EBITDA at a ${pct(facility.ebitdaMarginPct)} margin and a ` +
        `${usd(facility.dcf)} DCF enterprise value.`,
    )
  } else {
    paragraphs.push(
      "No facility financial snapshot was loaded for this scenario — the " +
        "current-state figures are modeled from default assumptions, not " +
        "facility data.",
    )
  }

  if (constructs && constructs.length > 0) {
    const totalVolume = constructs.reduce((s, c) => s + c.annualVolume, 0)
    const currentSpend = constructs.reduce(
      (s, c) => s + c.current * c.annualVolume,
      0,
    )
    const targetSpend = constructs.reduce(
      (s, c) => s + c.target * c.annualVolume,
      0,
    )
    const blendedRebatePct =
      targetSpend > 0
        ? constructs.reduce(
            (s, c) => s + c.rebatePercent * c.target * c.annualVolume,
            0,
          ) / targetSpend
        : constructs.reduce((s, c) => s + c.rebatePercent, 0) /
          constructs.length

    const priceClause =
      currentSpend > 0
        ? (() => {
            const change = (targetSpend - currentSpend) / currentSpend
            if (change < 0) return `runs ${pct(-change)} below current pricing`
            if (change > 0) return `runs ${pct(change)} above current pricing`
            return "holds current pricing"
          })()
        : "is priced without a current-price baseline"

    const plural = constructs.length === 1 ? "product" : "products"
    paragraphs.push(
      `The proposed deal covers ${constructs.length} ${plural} ` +
        `(${totalVolume.toLocaleString("en-US")} units/yr): Target pricing ${priceClause} ` +
        `with a ${formatPercent(blendedRebatePct)} blended rebate.`,
    )
  }

  const incremental =
    engine.incrementalRevenue >= 0
      ? `+${usd(engine.incrementalRevenue)}`
      : usd(engine.incrementalRevenue)
  let winParagraph =
    `The deterministic model puts win probability at ${pct(engine.winProbability)}. ` +
    `Winning moves vendor revenue from ${usd(engine.currentRevenue)} to ` +
    `${usd(engine.targetRevenue)} (${incremental}) and blended market share to ` +
    `${pct(engine.blendedMarketShare)}, with ${usd(engine.territoryRecurringRevenue)} ` +
    `counting as territory recurring revenue.`
  if (engine.capitalRoboticRevenue > 0) {
    winParagraph +=
      ` The deal also carries ${usd(engine.capitalRoboticRevenue)} of capital / robotic ` +
      `revenue, which does not hit the territory number.`
  }
  paragraphs.push(winParagraph)

  let offerParagraph =
    `It scores ${score.overall}/100 on the opportunity model ` +
    `(${score.winProbability.riskLevel.toLowerCase()} risk). ` +
    `Recommended action: ${score.winProbability.recommendedAction}.`
  if (score.recommendedOffer.items.length > 0) {
    offerParagraph +=
      ` To reach ${score.recommendedOffer.targetConversionPct}% conversion, the ` +
      `recommended offer includes ${score.recommendedOffer.items.join(", ")}.`
  }
  paragraphs.push(offerParagraph)

  return paragraphs
}

export interface FacilityProposalNarrativeInput {
  scenario: NarrativeScenario
  constructs?: NarrativeConstruct[] | null
}

export function facilityProposedPrice(c: {
  target: number
  ask?: number
}): number {
  return c.ask != null && c.ask > 0 ? c.ask : c.target
}

export function buildFacilityProposalNarrative(
  input: FacilityProposalNarrativeInput,
): string[] {
  const { scenario, constructs } = input
  const paragraphs: string[] = []

  const priceMove =
    scenario.priceChangePct < 0
      ? `pricing ${pct(-scenario.priceChangePct)} below current levels`
      : scenario.priceChangePct > 0
        ? `a ${pct(scenario.priceChangePct)} price adjustment`
        : "pricing held at current levels"
  paragraphs.push(
    `${scenario.division} is pleased to present ${scenario.facility} with a ` +
      `supply partnership proposal offering ${priceMove}.`,
  )

  if (constructs && constructs.length > 0) {
    const withAsk = constructs as Array<
      NarrativeConstruct & { ask?: number }
    >
    const totalVolume = withAsk.reduce((s, c) => s + c.annualVolume, 0)
    const currentSpend = withAsk.reduce(
      (s, c) => s + c.current * c.annualVolume,
      0,
    )
    const proposedSpend = withAsk.reduce(
      (s, c) => s + facilityProposedPrice(c) * c.annualVolume,
      0,
    )
    const rebateValue = withAsk.reduce(
      (s, c) =>
        s +
        facilityProposedPrice(c) * c.annualVolume * (c.rebatePercent / 100),
      0,
    )
    const plural = withAsk.length === 1 ? "product" : "products"
    let dealParagraph =
      `The proposal covers ${withAsk.length} ${plural} across ` +
      `${totalVolume.toLocaleString("en-US")} units per year.`
    if (currentSpend > 0 && proposedSpend > 0) {
      const savings = currentSpend - proposedSpend
      dealParagraph +=
        savings > 0
          ? ` At proposed pricing, annual spend moves from ${usd(currentSpend)} to ` +
            `${usd(proposedSpend)} — an estimated ${usd(savings)} ` +
            `(${pct(savings / currentSpend)}) in annual savings.`
          : ` At proposed pricing, annual spend on these products is ${usd(proposedSpend)}.`
    }
    if (rebateValue > 0) {
      dealParagraph += ` Rebate terms add an estimated ${usd(rebateValue)} per year.`
    }
    paragraphs.push(dealParagraph)
  }

  if (scenario.targetShare > 0) {
    paragraphs.push(
      `The proposal is structured around a ${pct(scenario.targetShare)} category ` +
        `commitment${
          scenario.expectedVolumeGrowthPct !== 0
            ? `, with pricing built to support ${pct(Math.abs(scenario.expectedVolumeGrowthPct))} ` +
              `${scenario.expectedVolumeGrowthPct > 0 ? "expected category growth" : "anticipated category contraction"}`
            : ""
        }.`,
    )
  }

  return paragraphs
}
