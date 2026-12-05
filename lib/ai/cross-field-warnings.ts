import type { ExtractedContractData } from "@/lib/ai/schemas"
import {
  buildEquipmentContributionSchedule,
  describeDroppedTerm,
  describeUnknownTypeTerm,
  extractedTermScope,
  prepareExtractedTerms,
} from "@/lib/ai/extracted-terms"
import {
  aiTierRebateTypeForTerm,
  normalizeAIRebateValueChecked,
  subOnePercentRebateMessage,
  rejectedRebateValueMessage,
} from "@/lib/contracts/rebate-value-normalize"

export interface ContractWarning {
  path: string[]
  severity: "warning" | "info"
  message: string
}

const GENERIC_CATEGORY_WORDS = new Set([
  "product",
  "products",
  "general",
  "other",
  "others",
  "supplies",
  "supply",
  "medical",
  "surgical",
  "equipment",
  "capital",
  "rebate",
  "rebates",
  "spend",
  "annual",
  "contract",
  "consumables",
  "items",
  "total",
  "tier",
  "tiers",
  "qualified",
  "category",
  "categories",
])

function normalizeWords(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function categoryWordInTermName(
  termName: string,
  categories: readonly (string | null | undefined)[],
): string | null {
  const name = ` ${normalizeWords(termName)} `
  if (name.trim() === "") return null
  for (const category of categories) {
    const phrase = normalizeWords(category ?? "")
    if (!phrase) continue
    if (phrase.length >= 4 && name.includes(` ${phrase} `)) return category as string
    for (const word of phrase.split(" ")) {
      if (word.length < 4 || GENERIC_CATEGORY_WORDS.has(word)) continue
      if (name.includes(` ${word} `)) return category as string
    }
  }
  return null
}

export interface TermScopeCheckTerm {
  termName: string
  appliesTo: string | null | undefined
  extractedAppliesTo?: string | null
}

export function findTermScopeWarnings(input: {
  terms: readonly TermScopeCheckTerm[]
  categories: readonly (string | null | undefined)[]
  vendorName?: string | null
}): ContractWarning[] {
  const { terms, categories } = input
  const scopeOptions = { vendorName: input.vendorName }
  if (terms.length < 2) return []
  const warnings: ContractWarning[] = []
  for (const [idx, term] of terms.entries()) {
    if (extractedTermScope(term.appliesTo, scopeOptions).appliesTo !== "all_products") continue
    const extracted = extractedTermScope(term.extractedAppliesTo, scopeOptions)
    const word = categoryWordInTermName(term.termName, categories)
    if (extracted.appliesTo !== "all_products") {
      warnings.push({
        path: ["terms", String(idx), "appliesTo"],
        severity: "warning",
        message: `Term "${term.termName}" is set to All Products, but the contract limits it to ${
          extracted.scopeLabel ? `"${extracted.scopeLabel}"` : "specific products"
        }. With ${terms.length} rebate terms it would pay on spend that belongs to the others. Set its Product Scope.`,
      })
    } else if (word) {
      warnings.push({
        path: ["terms", String(idx), "appliesTo"],
        severity: "warning",
        message: `Term "${term.termName}" is set to All Products, but its name mentions "${word}". With ${terms.length} rebate terms, check whether it should be limited to that category.`,
      })
    }
  }
  return warnings
}

export function findContractWarnings(
  data: ExtractedContractData,
  options: { finalTerms?: readonly TermScopeCheckTerm[] } = {},
): ContractWarning[] {
  const warnings: ContractWarning[] = []
  const prepared = prepareExtractedTerms(data.terms)

  for (const dropped of prepared.dropped) {
    warnings.push({ path: ["terms"], severity: "info", message: describeDroppedTerm(dropped) })
  }
  for (const term of prepared.unknownTypeTerms) {
    warnings.push({ path: ["terms"], severity: "warning", message: describeUnknownTypeTerm(term) })
  }
  for (const term of prepared.equipmentTerms) {
    const schedule = buildEquipmentContributionSchedule({
      term,
      paymentCadence: data.paymentCadence,
      termMonths: data.termMonths,
      capitalCost: data.capitalCost,
    })
    if (!schedule) {
      warnings.push({
        path: ["terms"],
        severity: "warning",
        message: `"${term.termName}" looks like an equipment contribution schedule but carries no amounts. Enter the schedule on the capital item.`,
      })
      continue
    }
    warnings.push({
      path: ["terms"],
      severity: "info",
      message: `"${schedule.termName}" is an equipment contribution schedule, not a rebate. Its ${schedule.rows.length} scheduled amounts go to the capital schedule and no rebate tiers are created from it.`,
    })
    for (const message of schedule.warnings) {
      warnings.push({ path: ["terms"], severity: "warning", message })
    }
  }
  for (const term of prepared.rebateTerms) {
    for (const tier of term.tiers ?? []) {
      const rebateType = aiTierRebateTypeForTerm(term.mappedTermType, tier.rebateType)
      const checked = normalizeAIRebateValueChecked(rebateType, tier.rebateValue)
      if (checked.rejected !== null) {
        warnings.push({
          path: ["terms"],
          severity: "warning",
          message: rejectedRebateValueMessage(term.termName, tier.tierNumber, checked.rejected),
        })
      }
      if (checked.subOnePercent !== null) {
        warnings.push({
          path: ["terms"],
          severity: "warning",
          message: subOnePercentRebateMessage(term.termName, tier.tierNumber, checked.subOnePercent),
        })
      }
    }
  }
  warnings.push(
    ...findTermScopeWarnings({
      terms:
        options.finalTerms ??
        prepared.rebateTerms.map((t) => ({
          termName: t.termName,
          appliesTo: t.appliesTo,
          extractedAppliesTo: t.appliesTo,
        })),
      categories: [data.productCategory, ...(data.productCategories ?? [])],
      vendorName: data.vendorName,
    }),
  )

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
