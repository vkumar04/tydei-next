"use client"

import { missingCategoryScopeTerms } from "@/lib/contracts/term-scope-check"
import { seedTermDates, termsSaveProblem } from "@/lib/contracts/terms-page-save"
import { clientErrorMessage } from "@/lib/action-result"
import { useState, useCallback, useMemo } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { invalidateContractLedgerQueries } from "@/hooks/contract-ledger-invalidation"
import { useContract } from "@/hooks/use-contracts"
import {
  getContractTerms,
  createContractTerm,
  updateContractTerm,
  deleteContractTerm,
  upsertContractTiers,
} from "@/lib/actions/contract-terms"
import { getCategories } from "@/lib/actions/categories"
import { getContractPricing } from "@/lib/actions/pricing-files"
import { ContractTermsDisplay } from "@/components/contracts/contract-terms-display"
import { ContractTermsEntry } from "@/components/contracts/contract-terms-entry"
import { PageHeader } from "@/components/shared/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ArrowLeft, Pencil, Save, X } from "lucide-react"
import { toast } from "sonner"
import Link from "next/link"
import type { TermFormValues, TierInput } from "@/lib/validators/contract-terms"
import { ReadOnlyGuard } from "@/components/shared/auth/can"

interface ContractTermsPageClientProps {
  contractId: string
}

export function ContractTermsPageClient({ contractId }: ContractTermsPageClientProps) {
  const queryClient = useQueryClient()
  const { data: contract, isLoading: contractLoading } = useContract(contractId)
  const { data: terms, isLoading: termsLoading } = useQuery({
    queryKey: queryKeys.contractTerms.list(contractId),
    queryFn: () => getContractTerms(contractId),
  })

  const { data: allCategories } = useQuery({
    queryKey: queryKeys.categories.all,
    queryFn: () => getCategories(),
  })

  const { data: pricingItems } = useQuery({
    queryKey: queryKeys.contracts.pricing(contractId),
    queryFn: () => getContractPricing(contractId),
    enabled: !!contractId,
  })

  const availableItems = useMemo(
    () =>
      (pricingItems ?? []).map((p) => ({
        vendorItemNo: p.vendorItemNo,
        description: p.description ?? null,
      })),
    [pricingItems],
  )

  const availableCategories = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>()
    if (contract?.productCategory) {
      map.set(contract.productCategory.id, {
        id: contract.productCategory.id,
        name: contract.productCategory.name,
      })
    }
    for (const cc of contract?.contractCategories ?? []) {
      const pc = cc.productCategory
      if (pc?.id && pc?.name && !map.has(pc.id)) {
        map.set(pc.id, { id: pc.id, name: pc.name })
      }
    }
    if (map.size === 0 && allCategories) {
      for (const c of allCategories) {
        map.set(c.id, { id: c.id, name: c.name })
      }
    }
    return Array.from(map.values())
  }, [contract, allCategories])

  const [editing, setEditing] = useState(false)
  const [editTerms, setEditTerms] = useState<TermFormValues[]>([])
  const [saving, setSaving] = useState(false)

  const startEditing = useCallback(() => {
    if (!terms) return
    const mapped: TermFormValues[] = terms.map((t) => ({
      id: t.id,
      termName: t.termName,
      termType: t.termType as TermFormValues["termType"],
      baselineType: t.baselineType as TermFormValues["baselineType"],
      evaluationPeriod: t.evaluationPeriod ?? "annual",
      paymentTiming: t.paymentTiming ?? "quarterly",
      appliesTo: t.appliesTo ?? "all_products",
      rebateMethod: (t.rebateMethod ?? "cumulative") as TermFormValues["rebateMethod"],
      effectiveStart: String(t.effectiveStart).slice(0, 10),
      effectiveEnd: String(t.effectiveEnd).slice(0, 10),
      spendBaseline: t.spendBaseline ? Number(t.spendBaseline) : undefined,
      scopedCategoryIds: t.categories ?? [],
      scopedItemNumbers: (t.products ?? []).map((p) => p.vendorItemNo),
      minimumPurchaseCommitment:
        t.minimumPurchaseCommitment !== null
          ? Number(t.minimumPurchaseCommitment)
          : null,
      tiers: t.tiers.map((tier) => ({
        id: tier.id,
        tierNumber: tier.tierNumber,
        spendMin: Number(tier.spendMin),
        spendMax: tier.spendMax ? Number(tier.spendMax) : undefined,
        volumeMin: tier.volumeMin ?? undefined,
        volumeMax: tier.volumeMax ?? undefined,
        marketShareMin: tier.marketShareMin ? Number(tier.marketShareMin) : undefined,
        marketShareMax: tier.marketShareMax ? Number(tier.marketShareMax) : undefined,
        rebateType: tier.rebateType as TierInput["rebateType"],
        rebateValue: Number(tier.rebateValue),
      })),
    }))
    setEditTerms(mapped)
    setEditing(true)
  }, [terms])

  const cancelEditing = () => {
    setEditing(false)
    setEditTerms([])
  }

  const handleSave = async () => {
    const termsToSave = seedTermDates(editTerms, contract)
    const missingScope = missingCategoryScopeTerms(termsToSave)
    if (missingScope.length > 0) {
      toast.error(
        `Choose a category for ${missingScope.map((n) => `"${n}"`).join(", ")}, or set the Product Scope to All Products, before saving.`,
      )
      return
    }
    const problem = termsSaveProblem(termsToSave, contractId)
    if (problem) {
      toast.error(`${problem}. Nothing was saved.`)
      return
    }
    setEditTerms(termsToSave)
    setSaving(true)
    const saved = [...termsToSave]
    let wrote = false
    try {
      const editIds = new Set(termsToSave.filter((t) => t.id).map((t) => t.id!))

      for (const term of terms ?? []) {
        if (!editIds.has(term.id)) {
          await deleteContractTerm(term.id)
          wrote = true
        }
      }

      for (const [index, term] of termsToSave.entries()) {
        if (term.id) {
          const { id, tiers, ...rest } = term
          await updateContractTerm(id, rest)
          wrote = true
          await upsertContractTiers(id, tiers)
        } else {
          const { id: _id, ...rest } = term
          const created = await createContractTerm({ ...rest, contractId })
          saved[index] = { ...term, id: created.id }
        }
        wrote = true
      }

      await invalidateContractLedgerQueries(queryClient, contractId)
      await queryClient.invalidateQueries({
        queryKey: queryKeys.contractTerms.list(contractId),
      })
      toast.success("Terms saved successfully")
      setEditing(false)
    } catch (error) {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.contractTerms.list(contractId),
      })
      setEditTerms(saved)
      const reason = clientErrorMessage(error, "Failed to save terms").replace(/\.+$/, "")
      toast.error(
        wrote
          ? `${reason}. Changes before the failure were saved; fix the problem and save again.`
          : `${reason}. Nothing was saved.`,
      )
    } finally {
      setSaving(false)
    }
  }

  const isLoading = contractLoading || termsLoading

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${contract?.name ?? "Contract"} — Terms`}
        description="View and manage contract terms and tier structures"
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/dashboard/contracts/${contractId}`}>
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            {editing ? (
              <>
                <Button variant="outline" size="sm" onClick={cancelEditing} disabled={saving}>
                  <X className="size-4" /> Cancel
                </Button>
                <Button size="sm" onClick={handleSave} disabled={saving}>
                  <Save className="size-4" /> {saving ? "Saving..." : "Save"}
                </Button>
              </>
            ) : (
              <ReadOnlyGuard title="Read-only access can't edit terms">
                <Button size="sm" onClick={startEditing}>
                  <Pencil className="size-4" /> Edit Terms
                </Button>
              </ReadOnlyGuard>
            )}
          </div>
        }
      />

      {editing ? (
        <ContractTermsEntry
          terms={editTerms}
          onChange={setEditTerms}
          availableCategories={availableCategories}
          contractType={contract?.contractType}
          availableItems={availableItems}
          contractDates={contract ?? undefined}
        />
      ) : (
        <ContractTermsDisplay
          terms={terms ?? []}
          currentSpend={contract?.currentSpend ?? undefined}
          termScopedSpend={contract?.termScopedSpend}
          termPaidShare={contract?.termPaidShare}
          termTierState={contract?.termTierState}
          currentMarketShare={contract?.currentMarketShare != null ? Number(contract.currentMarketShare) : null}
          complianceRate={contract?.complianceRate != null ? Number(contract.complianceRate) : null}
        />
      )}
    </div>
  )
}
