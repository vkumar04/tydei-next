"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export interface CategorySuggestionRow {
  contractId: string
  contractName: string
  vendorName: string
  contractType: string
  categoryName: string
  templateTerm: {
    termName: string
    termType: string
    appliesTo: string
    rebateMethod: string
    evaluationPeriod: string
    paymentTiming: string
    categories: string[]
    tiers: Array<{
      tierNumber: number
      spendMin: number
      spendMax: number | null
      rebateType: string
      rebateValue: number
    }>
  } | null
}

export async function getCategorySuggestions(input: {
  category: string
  excludeVendorId?: string
}): Promise<CategorySuggestionRow[]> {
  try {
    const { facility } = await requireFacility()
    if (!input.category || input.category.trim().length === 0) return []

    const contracts = await prisma.contract.findMany({
      where: {
        AND: [contractsOwnedByFacility(facility.id), engineEligibleContractWhere()],
        ...(input.excludeVendorId && {
          vendorId: { not: input.excludeVendorId },
        }),
        OR: [
          {
            terms: {
              some: {
                appliesTo: "specific_category",
                categories: { has: input.category },
              },
            },
          },
          { productCategory: { name: input.category } },
        ],
      },
      select: {
        id: true,
        name: true,
        contractType: true,
        vendor: { select: { name: true } },
        terms: {
          where: { tiers: { some: {} } },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: {
            termName: true,
            termType: true,
            appliesTo: true,
            rebateMethod: true,
            evaluationPeriod: true,
            paymentTiming: true,
            categories: true,
            tiers: {
              orderBy: { tierNumber: "asc" },
              select: {
                tierNumber: true,
                spendMin: true,
                spendMax: true,
                rebateType: true,
                rebateValue: true,
              },
            },
          },
        },
      },
      take: 10,
    })

    const result: CategorySuggestionRow[] = contracts.map((c) => {
      const t = c.terms[0]
      return {
        contractId: c.id,
        contractName: c.name,
        vendorName: c.vendor.name,
        contractType: c.contractType,
        categoryName: input.category,
        templateTerm: t
          ? {
              termName: t.termName,
              termType: t.termType,
              appliesTo: t.appliesTo,
              rebateMethod: t.rebateMethod ?? "cumulative",
              evaluationPeriod: t.evaluationPeriod ?? "annual",
              paymentTiming: t.paymentTiming ?? "quarterly",
              categories: t.categories,
              tiers: t.tiers.map((tier) => ({
                tierNumber: tier.tierNumber,
                spendMin: Number(tier.spendMin),
                spendMax:
                  tier.spendMax === null ? null : Number(tier.spendMax),
                rebateType: tier.rebateType,
                rebateValue: Number(tier.rebateValue),
              })),
            }
          : null,
      }
    })
    return serialize(result)
  } catch (err) {
    console.error("[getCategorySuggestions]", err, {
      category: input.category,
    })
    throw err
  }
}
