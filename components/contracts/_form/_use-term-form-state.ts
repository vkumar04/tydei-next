"use client"

import { useEffect, useMemo, useRef } from "react"
import { useQuery } from "@tanstack/react-query"
import { getCategories } from "@/lib/actions/categories"
import { queryKeys } from "@/lib/query-keys"
import type { TermFormValues } from "@/lib/validators/contract-terms"
import { NON_PERCENT_TIER_TERM_TYPES } from "./_term-type-config"
import {
  reseedNewTermDates,
  type NewTermContractDates,
} from "@/lib/contracts/terms-page-save"

export function useResolvedCategories(
  availableCategories: { id: string; name: string }[],
): { id: string; name: string }[] {
  const { data: fallbackCategories } = useQuery({
    queryKey: queryKeys.categories.all,
    queryFn: () => getCategories(),
    enabled: availableCategories.length === 0,
  })

  const resolvedCategories = useMemo(() => {
    if (availableCategories.length > 0) return availableCategories
    return (fallbackCategories ?? []).map((c) => ({ id: c.id, name: c.name }))
  }, [availableCategories, fallbackCategories])

  return resolvedCategories
}

export function useTieInTermDefaults(
  contractType: string | undefined,
  terms: TermFormValues[],
  onChange: (terms: TermFormValues[]) => void,
): void {
  useEffect(() => {
    if (contractType !== "tie_in") return
    if (terms.length === 0) return
    let changed = false
    const next = terms.map((t) => {
      const patch: Partial<TermFormValues> = {}
      if (t.termMonths == null) {
        patch.termMonths = 60
        changed = true
      }
      if (t.downPayment == null) {
        patch.downPayment = 0
        changed = true
      }
      if (t.paymentCadence == null) {
        patch.paymentCadence = "monthly"
        changed = true
      }
      if (t.shortfallHandling == null) {
        patch.shortfallHandling = "carry_forward"
        changed = true
      }
      if (t.amortizationShape == null) {
        patch.amortizationShape = "symmetrical"
        changed = true
      }
      return Object.keys(patch).length > 0 ? { ...t, ...patch } : t
    })
    if (changed) onChange(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractType, terms.length])
}

export function useTermShapeSelfHeal(
  terms: TermFormValues[],
  onChange: (terms: TermFormValues[]) => void,
): void {
  useEffect(() => {
    if (terms.length === 0) return
    const PER_OCC = new Set([
      "volume_rebate",
      "rebate_per_use",
      "capitated_pricing_rebate",
    ])
    let changed = false
    const next = terms.map((t) => {
      const patch: Partial<TermFormValues> = {}
      const expectedBaseline: TermFormValues["baselineType"] | null = PER_OCC.has(
        t.termType,
      )
        ? "volume_based"
        : null
      if (expectedBaseline && t.baselineType !== expectedBaseline) {
        patch.baselineType = expectedBaseline
      }
      if (
        t.termType === "volume_rebate" &&
        t.volumeType == null
      ) {
        patch.volumeType = "procedure_code"
      }
      if (NON_PERCENT_TIER_TERM_TYPES.has(t.termType) && t.tiers) {
        const fixedTiers = t.tiers.map((tier) => {
          if (tier.rebateType !== "percent_of_spend") return tier
          const preservedDollarValue = Number(tier.rebateValue ?? 0) * 100
          return {
            ...tier,
            rebateType: "fixed_rebate" as const,
            rebateValue: preservedDollarValue,
          }
        })
        const tiersChanged = fixedTiers.some((tier, idx) => tier !== t.tiers[idx])
        if (tiersChanged) patch.tiers = fixedTiers
      }
      if (Object.keys(patch).length > 0) {
        changed = true
        return { ...t, ...patch }
      }
      return t
    })
    if (changed) onChange(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

function termDateKey(value: string | Date | null | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}

export function useReseedNewTermDates(
  terms: TermFormValues[],
  onChange: (terms: TermFormValues[]) => void,
  contractDates: NewTermContractDates | undefined,
): void {
  const startKey = termDateKey(contractDates?.effectiveDate)
  const endKey = termDateKey(contractDates?.expirationDate)
  const previousRef = useRef<NewTermContractDates | undefined>(contractDates)
  useEffect(() => {
    const previous = previousRef.current
    const next = { effectiveDate: startKey || null, expirationDate: endKey || null }
    previousRef.current = next
    const reseeded = reseedNewTermDates(terms, previous, next)
    if (reseeded) onChange(reseeded)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey, endKey])
}
