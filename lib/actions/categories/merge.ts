"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { revalidatePath } from "next/cache"

export interface MergeCategoriesInput {
  canonicalName: string
  aliasNames: string[]
}

export interface MergeCategoriesResult {
  canonicalName: string
  cogRowsUpdated: number
  pricingRowsUpdated: number
  pricingFileRowsUpdated: number
  aliasesMerged: string[]
}

export async function mergeCategories(
  input: MergeCategoriesInput,
): Promise<MergeCategoriesResult> {
  const { facility } = await requireFacility()
  await requireCan("settings.manage")
  const canonical = input.canonicalName.trim()
  if (!canonical) {
    throw new Error("canonicalName cannot be empty")
  }
  const aliases = input.aliasNames
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== canonical)
  if (aliases.length === 0) {
    return {
      canonicalName: canonical,
      cogRowsUpdated: 0,
      pricingRowsUpdated: 0,
      pricingFileRowsUpdated: 0,
      aliasesMerged: [],
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    const cog = await tx.cOGRecord.updateMany({
      where: { facilityId: facility.id, category: { in: aliases } },
      data: { category: canonical },
    })
    const pricing = await tx.contractPricing.updateMany({
      where: {
        contract: { facilityId: facility.id },
        category: { in: aliases },
      },
      data: { category: canonical },
    })
    const pricingFile = await tx.pricingFile.updateMany({
      where: { facilityId: facility.id, category: { in: aliases } },
      data: { category: canonical },
    })
    return {
      cogRowsUpdated: cog.count,
      pricingRowsUpdated: pricing.count,
      pricingFileRowsUpdated: pricingFile.count,
    }
  })

  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard/settings/categories")

  console.info("[mergeCategories] merged", {
    facilityId: facility.id,
    canonical,
    aliases,
    ...result,
  })

  return {
    canonicalName: canonical,
    aliasesMerged: aliases,
    ...result,
  }
}
