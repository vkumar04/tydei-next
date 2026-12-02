import type { ExtractedContractData } from "@/lib/ai/schemas"

export interface ContractWarning {
  path: string[]
  severity: "warning" | "info"
  message: string
}

export function findContractWarnings(
  data: ExtractedContractData,
): ContractWarning[] {
  const warnings: ContractWarning[] = []

  if (data.effectiveDate && data.expirationDate) {
    if (new Date(data.effectiveDate) >= new Date(data.expirationDate)) {
      warnings.push({
        path: ["expirationDate"],
        severity: "warning",
        message: `Expiration date (${data.expirationDate}) is on or before effective date (${data.effectiveDate}).`,
      })
    }
  }

  if (!data.terms || data.terms.length === 0) {
    warnings.push({
      path: ["terms"],
      severity: "warning",
      message:
        "No rebate terms were extracted. The contract may have only locked pricing, or the extractor missed the terms section.",
    })
  }

  if (data.productCategories) {
    const empties = data.productCategories.filter((c) => !c || c.trim() === "")
    if (empties.length > 0) {
      warnings.push({
        path: ["productCategories"],
        severity: "info",
        message: `${empties.length} empty entr${empties.length === 1 ? "y" : "ies"} in product categories — clean up before saving.`,
      })
    }
    const lower = data.productCategories.map((c) => c?.toLowerCase().trim())
    const dupes = lower.filter((c, i) => c && lower.indexOf(c) !== i)
    if (dupes.length > 0) {
      warnings.push({
        path: ["productCategories"],
        severity: "info",
        message: `Duplicate product categories detected: ${[...new Set(dupes)].join(", ")}.`,
      })
    }
  }

  for (const [termIdx, term] of (data.terms ?? []).entries()) {
    if (!term.tiers || term.tiers.length < 2) continue

    const sortedByTierNumber = [...term.tiers].sort(
      (a, b) => a.tierNumber - b.tierNumber,
    )

    const spendMins = sortedByTierNumber.map((t) => t.spendMin)
    if (spendMins.every((v) => v != null)) {
      for (let i = 1; i < spendMins.length; i++) {
        if (spendMins[i]! <= spendMins[i - 1]!) {
          warnings.push({
            path: ["terms", String(termIdx), "tiers"],
            severity: "warning",
            message: `Term "${term.termName}" tier ${i + 1} spendMin ($${spendMins[i]?.toLocaleString()}) is not greater than tier ${i} spendMin ($${spendMins[i - 1]?.toLocaleString()}). Tiers should escalate.`,
          })
          break
        }
      }
    }

    const volMins = sortedByTierNumber
      .map((t) => t.volumeMin)
      .filter((v) => v != null) as number[]
    if (volMins.length >= 2) {
      for (let i = 1; i < volMins.length; i++) {
        if (volMins[i] <= volMins[i - 1]) {
          warnings.push({
            path: ["terms", String(termIdx), "tiers"],
            severity: "warning",
            message: `Term "${term.termName}" volumeMin should escalate across tiers.`,
          })
          break
        }
      }
    }

    const msMins = sortedByTierNumber
      .map((t) => t.marketShareMin)
      .filter((v) => v != null) as number[]
    if (msMins.length >= 2) {
      for (let i = 1; i < msMins.length; i++) {
        if (msMins[i] <= msMins[i - 1]) {
          warnings.push({
            path: ["terms", String(termIdx), "tiers"],
            severity: "warning",
            message: `Term "${term.termName}" marketShareMin should escalate across tiers.`,
          })
          break
        }
      }
    }

    const zeroRebateTiers = sortedByTierNumber.filter(
      (t) => t.rebateValue === 0 || t.rebateValue == null,
    )
    if (zeroRebateTiers.length > 0 && zeroRebateTiers.length < term.tiers.length) {
      warnings.push({
        path: ["terms", String(termIdx), "tiers"],
        severity: "info",
        message: `Term "${term.termName}" has ${zeroRebateTiers.length} tier(s) with zero / missing rebateValue while other tiers have rebates. Verify the extractor caught all rates.`,
      })
    }
  }

  return warnings
}
