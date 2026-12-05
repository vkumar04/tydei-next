import type { MultiTermTimelineRow } from "@/lib/contracts/accrual"
import { serialize } from "@/lib/serialize"
import { resolveOverlayTierRate } from "@/lib/contracts/tier-rebate-label"
import {
  anchoredPeriodKeyForEval,
  evaluationAnchorMonth,
  monthKeyEndOfMonth,
  monthKeyToDate,
} from "./month-buckets"
import type { AssembleRowsContext, TimelineRowWithVolume } from "./types"

export function assembleTimelineRows(ctx: AssembleRowsContext) {
  const {
    contract,
    termsWithTiers,
    VOLUME_WALK_TERM_TYPES,
    termConfigs,
    method,
    monthsTimeline,
    unionSpendByMonth,
    perTermResults,
    volumeByMonth,
    inProgressVolumeByTermMonth,
    volumeDisplayByTermMonth,
    overlayRebateRows,
    marketShareDisplay,
    isVolumeRebate,
  } = ctx

  const allSameEval =
    termConfigs.length > 0 &&
    termConfigs.every(
      (c) => c.evaluationPeriod === termConfigs[0].evaluationPeriod,
    )
  const primaryEval = allSameEval
    ? termConfigs[0].evaluationPeriod
    : ("lifetime" as const)
  const anchorMonth = evaluationAnchorMonth(
    primaryEval,
    termConfigs.map(
      (c) =>
        new Date(
          Math.max(
            contract.effectiveDate.getTime(),
            c.effectiveStart?.getTime() ?? -Infinity,
          ),
        ),
    ),
  )
  function periodKeyFor(month: string): string {
    return anchoredPeriodKeyForEval(month, primaryEval, anchorMonth)
  }
  let runningCumulative = 0
  let currentPeriodKey: string | null = null
  const asOf = ctx.asOf ?? new Date()
  const rows: TimelineRowWithVolume[] = monthsTimeline.map((month, i) => {
    const totalSpend = unionSpendByMonth.get(month) ?? 0
    let totalAccrued = 0
    let totalProjected = 0
    let totalGrowthBaseline = 0
    let bestTier = 0
    let bestPercent = 0
    let bestContribution = -1
    let bestRebateType: string | null = null
    let bestRebateValue = 0
    const contributions: MultiTermTimelineRow["termContributions"] = []

    const monthStart = monthKeyToDate(month)
    const monthEnd = monthKeyEndOfMonth(month)

    for (const {
      termIndex,
      rows: tRows,
      config,
      series,
      projectedByMonth,
    } of perTermResults) {
      const sourceTerm = termsWithTiers[termIndex]
      const startOk =
        config.effectiveStart == null || config.effectiveStart <= monthEnd
      const endOk =
        config.effectiveEnd == null || config.effectiveEnd >= monthStart
      if (!startOk || !endOk) continue

      const row = tRows[i]
      const entry = series[i]
      if (!row || !entry) continue

      const isVolumeWalkTerm = VOLUME_WALK_TERM_TYPES.has(sourceTerm.termType)
      const inProgressVolume = isVolumeWalkTerm
        ? inProgressVolumeByTermMonth.get(sourceTerm.id)?.get(month)
        : undefined
      const volumeDisplay = isVolumeWalkTerm
        ? volumeDisplayByTermMonth.get(sourceTerm.id)?.get(month)
        : undefined
      const walkAccrual = isVolumeWalkTerm
        ? (inProgressVolume?.accrued ?? 0)
        : row.accruedAmount
      totalAccrued += walkAccrual
      totalProjected += isVolumeWalkTerm
        ? walkAccrual
        : (projectedByMonth?.get(month) ?? 0)
      totalGrowthBaseline += Number(row.growthBaselineApplied ?? 0)
      if (walkAccrual > 0) {
        contributions.push({
          termIndex,
          accruedAmount: walkAccrual,
          tierAchieved:
            volumeDisplay?.tierAchieved ??
            inProgressVolume?.tierAchieved ??
            row.tierAchieved,
          rebatePercent:
            volumeDisplay?.rebatePercent ??
            inProgressVolume?.rebatePercent ??
            row.rebatePercent,
        })
      }
      const candidateTier = volumeDisplay
        ? volumeDisplay.tierAchieved
        : row.tierAchieved
      const candidatePercent = volumeDisplay
        ? volumeDisplay.rebatePercent
        : row.rebatePercent
      const tierBeat = candidateTier > bestTier
      const sameTierBetterRate =
        candidateTier === bestTier && candidatePercent > bestPercent
      const sameTierBetterAccrual =
        candidateTier === bestTier &&
        candidatePercent === bestPercent &&
        row.accruedAmount > bestContribution
      if (tierBeat || sameTierBetterRate || sameTierBetterAccrual) {
        bestContribution = row.accruedAmount
        bestTier = candidateTier
        bestPercent = candidatePercent
        if (volumeDisplay) {
          bestRebateType = volumeDisplay.rebateType
          bestRebateValue = volumeDisplay.rebateValue
        } else {
          const sourceTier = sourceTerm.tiers.find(
            (t) => t.tierNumber === row.tierAchieved,
          )
          bestRebateType = sourceTier?.rebateType ?? null
          bestRebateValue = sourceTier ? Number(sourceTier.rebateValue) : 0
        }
      }
    }

    const pKey = periodKeyFor(month)
    if (pKey !== currentPeriodKey) {
      currentPeriodKey = pKey
      runningCumulative = 0
    }
    runningCumulative += totalSpend
    return {
      month,
      spend: totalSpend,
      cumulativeSpend: runningCumulative,
      accruedAmount: totalAccrued,
      tierAchieved: bestTier,
      rebatePercent: bestPercent,
      termContributions: contributions,
      volume: volumeByMonth.get(month) ?? 0,
      achievedRebateType: bestRebateType,
      achievedRebateValue: bestRebateValue,
      marketSharePercent: null,
      growthBaselineApplied: totalGrowthBaseline,
      projectedAmount: totalProjected,
    }
  })

  const cumulativeReset:
    | "monthly"
    | "quarterly"
    | "semi_annual"
    | "annual"
    | "lifetime" = primaryEval

  const overlayTermLabels: Array<{
    termIndex: number
    termName: string
    evaluationPeriod: string
  }> = []
  const walkIndexByTermId = new Map(
    termsWithTiers.map((t, i) => [t.id, i] as const),
  )
  const overlayIndexByTermId = new Map<string, number>()
  const overlayIndexFor = (termId: string | null): number | null => {
    if (!termId) return null
    const walkIdx = walkIndexByTermId.get(termId)
    if (walkIdx !== undefined) return walkIdx
    const existingIdx = overlayIndexByTermId.get(termId)
    if (existingIdx !== undefined) return existingIdx
    const term = contract.terms.find((t) => t.id === termId)
    if (!term) return null
    const idx = termsWithTiers.length + overlayTermLabels.length
    overlayIndexByTermId.set(termId, idx)
    overlayTermLabels.push({
      termIndex: idx,
      termName: term.termName ?? "Rebate term",
      evaluationPeriod: term.evaluationPeriod ?? "annual",
    })
    return idx
  }
  const byKey = new Map(rows.map((r) => [r.month, r]))

  for (const cr of overlayRebateRows) {
    if (!cr.payPeriodEnd) continue
    const monthKey = `${cr.payPeriodEnd.getUTCFullYear()}-${String(
      cr.payPeriodEnd.getUTCMonth() + 1,
    ).padStart(2, "0")}`
    const earned = Number(cr.rebateEarned ?? 0)
    const termId = cr.notes?.match(/term:(\S+)/)?.[1] ?? null
    const tierFromNotes = Number(cr.notes?.match(/tier (\d+)/)?.[1] ?? 0)
    const tierAchieved =
      tierFromNotes > 0
        ? tierFromNotes
        : termId
          ? (volumeDisplayByTermMonth.get(termId)?.get(monthKey)
              ?.tierAchieved ?? 0)
          : 0
    const termIndex = overlayIndexFor(termId)
    const overlayTerm = termId
      ? contract.terms.find((t) => t.id === termId)
      : undefined
    const overlayRate = resolveOverlayTierRate(overlayTerm, tierAchieved)

    let target = byKey.get(monthKey)
    if (!target) {
      target = {
        month: monthKey,
        spend: 0,
        cumulativeSpend: 0,
        accruedAmount: 0,
        tierAchieved: 0,
        rebatePercent: 0,
        termContributions: [],
        volume: 0,
        achievedRebateType: null,
        achievedRebateValue: 0,
        marketSharePercent: null,
        growthBaselineApplied: 0,
        projectedAmount: 0,
      }
      byKey.set(monthKey, target)
      rows.push(target)
    }
    target.accruedAmount += earned
    if (cr.payPeriodEnd.getTime() > asOf.getTime()) {
      target.projectedAmount += earned
    }
    if (termIndex !== null && earned > 0) {
      const existing = target.termContributions.find(
        (c) => c.termIndex === termIndex,
      )
      if (existing) {
        existing.accruedAmount += earned
        if (tierAchieved > existing.tierAchieved) {
          existing.tierAchieved = tierAchieved
          existing.rebatePercent = overlayRate
        }
      } else {
        target.termContributions.push({
          termIndex,
          accruedAmount: earned,
          tierAchieved,
          rebatePercent: overlayRate,
        })
      }
    }
  }

  if (marketShareDisplay) {
    for (const we of marketShareDisplay.windowEnds) {
      const termIndex = overlayIndexFor(we.termId)
      if (termIndex === null) continue
      let target = byKey.get(we.month)
      if (!target) {
        target = {
          month: we.month,
          spend: 0,
          cumulativeSpend: 0,
          accruedAmount: 0,
          tierAchieved: 0,
          rebatePercent: 0,
          termContributions: [],
          volume: 0,
          achievedRebateType: null,
          achievedRebateValue: 0,
          marketSharePercent: null,
          growthBaselineApplied: 0,
          projectedAmount: 0,
        }
        byKey.set(we.month, target)
        rows.push(target)
      }
      const existing = target.termContributions.find(
        (c) => c.termIndex === termIndex,
      )
      if (existing) continue
      target.termContributions.push({
        termIndex,
        accruedAmount: 0,
        tierAchieved: we.tierAchieved,
        rebatePercent: we.rebatePercent,
      })
    }
    for (const r of rows) {
      r.marketSharePercent =
        marketShareDisplay.shareByMonth.get(r.month) ?? null
    }
  }

  rows.sort((a, b) => (a.month < b.month ? -1 : 1))

  const displayRows: TimelineRowWithVolume[] =
    primaryEval === "monthly" || primaryEval === "lifetime"
      ? rows
      : (() => {
          const out: TimelineRowWithVolume[] = []
          let bucket: TimelineRowWithVolume | null = null
          const flush = () => {
            if (bucket) out.push(bucket)
            bucket = null
          }
          for (const r of rows) {
            const key = periodKeyFor(r.month)
            if (bucket && bucket.month !== key) flush()
            out.push(r)
            const cur: TimelineRowWithVolume | null = bucket
            if (!cur) {
              bucket = { ...r, month: key, isPeriodSubtotal: true }
              continue
            }
            const better: boolean =
              r.tierAchieved > cur.tierAchieved ||
              (r.tierAchieved === cur.tierAchieved &&
                r.rebatePercent > cur.rebatePercent)
            bucket = {
              ...cur,
              spend: cur.spend + r.spend,
              cumulativeSpend: r.cumulativeSpend,
              accruedAmount: cur.accruedAmount + r.accruedAmount,
              growthBaselineApplied:
                cur.growthBaselineApplied + r.growthBaselineApplied,
              projectedAmount: cur.projectedAmount + r.projectedAmount,
              volume: cur.volume + r.volume,
              tierAchieved: better ? r.tierAchieved : cur.tierAchieved,
              rebatePercent: better ? r.rebatePercent : cur.rebatePercent,
              achievedRebateType: better
                ? r.achievedRebateType
                : cur.achievedRebateType,
              achievedRebateValue: better
                ? r.achievedRebateValue
                : cur.achievedRebateValue,
              marketSharePercent:
                r.marketSharePercent ?? cur.marketSharePercent,
              termContributions: ((): MultiTermTimelineRow["termContributions"] => {
                const merged = new Map<
                  number,
                  MultiTermTimelineRow["termContributions"][number]
                >(cur.termContributions.map((c) => [c.termIndex, { ...c }]))
                for (const c of r.termContributions) {
                  const prev = merged.get(c.termIndex)
                  if (prev) {
                    prev.accruedAmount += c.accruedAmount
                    if (c.tierAchieved > prev.tierAchieved) {
                      prev.tierAchieved = c.tierAchieved
                      prev.rebatePercent = c.rebatePercent
                    }
                  } else {
                    merged.set(c.termIndex, { ...c })
                  }
                }
                return Array.from(merged.values())
              })(),
            }
          }
          flush()
          return out
        })()

  const termLabels = [
    ...termsWithTiers.map((t, i) => ({
      termIndex: i,
      termName: t.termName ?? `Term ${i + 1}`,
      evaluationPeriod: t.evaluationPeriod ?? "annual",
    })),
    ...overlayTermLabels,
  ]

  return serialize({
    rows: displayRows,
    method,
    termLabels,
    cumulativeReset,
    cumulativeAnchored: anchorMonth !== null,
    isVolumeRebate,
  })
}
