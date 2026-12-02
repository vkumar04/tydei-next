import { z } from "zod"
import { extractedContractSchema, type ExtractedContractData } from "./schemas"

type Term = ExtractedContractData["terms"][number]

export const chunkExtractSchema = extractedContractSchema.extend({
  contractName: z.string().nullable().optional(),
  vendorName: z.string().nullable().optional(),
  contractType: extractedContractSchema.shape.contractType
    .nullable()
    .optional(),
})

export type ChunkExtractData = z.infer<typeof chunkExtractSchema>

const firstNonEmptyString = (
  values: Array<string | null | undefined>,
): string | undefined => {
  for (const v of values) {
    if (typeof v === "string" && v.trim().length > 0) return v
  }
  return undefined
}

const firstDefined = <T>(values: Array<T | null | undefined>): T | undefined => {
  for (const v of values) {
    if (v !== null && v !== undefined) return v
  }
  return undefined
}

const termKey = (t: Term): string =>
  `${(t.termName ?? "").trim().toLowerCase()}|${(t.termType ?? "").trim().toLowerCase()}`

export function mergeExtractedContracts(
  parts: Array<ExtractedContractData | ChunkExtractData>,
): ExtractedContractData {
  if (parts.length === 0) {
    throw new Error("mergeExtractedContracts: no parts to merge")
  }
  if (parts.length === 1) {
    const only = parts[0]!
    return {
      ...only,
      contractName: only.contractName ?? "",
      vendorName: only.vendorName ?? "",
      contractType: only.contractType ?? "usage",
    } as ExtractedContractData
  }

  const head = parts[0]!

  const contractName =
    firstNonEmptyString(parts.map((p) => p.contractName)) ??
    head.contractName ??
    ""
  const vendorName =
    firstNonEmptyString(parts.map((p) => p.vendorName)) ??
    head.vendorName ??
    ""
  const contractType =
    firstDefined(parts.map((p) => p.contractType)) ?? head.contractType ?? "usage"

  const contractNumber = firstNonEmptyString(parts.map((p) => p.contractNumber))
  const effectiveDate = firstNonEmptyString(parts.map((p) => p.effectiveDate))
  const expirationDate = firstNonEmptyString(parts.map((p) => p.expirationDate))
  const description = firstNonEmptyString(parts.map((p) => p.description))
  const productCategory = firstNonEmptyString(parts.map((p) => p.productCategory))

  const totalValue = firstDefined(parts.map((p) => p.totalValue))
  const capitalCost = firstDefined(parts.map((p) => p.capitalCost))
  const interestRatePercent = firstDefined(
    parts.map((p) => p.interestRatePercent),
  )
  const termMonths = firstDefined(parts.map((p) => p.termMonths))
  const paymentCadence = firstDefined(parts.map((p) => p.paymentCadence))
  const downPayment = firstDefined(parts.map((p) => p.downPayment))

  const catSeen = new Set<string>()
  const productCategories: string[] = []
  for (const part of parts) {
    for (const cat of part.productCategories ?? []) {
      const key = cat.trim().toLowerCase()
      if (!key || catSeen.has(key)) continue
      catSeen.add(key)
      productCategories.push(cat)
    }
  }

  const confidences: Record<string, number> = {}
  for (const part of parts) {
    for (const [field, score] of Object.entries(part.fieldConfidences ?? {})) {
      if (typeof score !== "number") continue
      const prev = confidences[field]
      if (prev === undefined || score > prev) confidences[field] = score
    }
  }

  const termsByKey = new Map<string, Term>()
  for (const part of parts) {
    for (const term of part.terms ?? []) {
      const key = termKey(term)
      const prev = termsByKey.get(key)
      if (!prev) {
        termsByKey.set(key, term)
        continue
      }
      if ((term.tiers?.length ?? 0) > (prev.tiers?.length ?? 0)) {
        termsByKey.set(key, term)
      }
    }
  }

  return {
    contractName,
    contractNumber,
    vendorName,
    contractType,
    effectiveDate: effectiveDate ?? null,
    expirationDate: expirationDate ?? null,
    totalValue,
    capitalCost,
    interestRatePercent,
    termMonths,
    paymentCadence,
    downPayment,
    description,
    productCategory,
    productCategories: productCategories.length > 0 ? productCategories : undefined,
    fieldConfidences: Object.keys(confidences).length > 0 ? confidences : undefined,
    terms: Array.from(termsByKey.values()),
  }
}
