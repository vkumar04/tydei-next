"use server"

import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import {
  medicareRateOverrideSchema,
  medicareRateOverridesSchema,
} from "@/lib/validators/dividend-proposals"
import type { MedicareRateOverrideInput } from "@/lib/financial-analysis/medicare-asc-rates"

export interface MedicareRateOverrideView extends MedicareRateOverrideInput {
  id: string
  updatedAt: string
}

export async function listMedicareRateOverrides(): Promise<
  MedicareRateOverrideView[]
> {
  const { vendor } = await requireVendor()
  const rows = await prisma.medicareRateOverride.findMany({
    where: { vendorId: vendor.id },
    orderBy: { group: "asc" },
  })
  return serialize(
    rows.map((r) => ({
      id: r.id,
      group: r.group,
      label: r.label ?? undefined,
      code: r.code,
      medicareRate: r.medicareRate,
      note: r.note ?? undefined,
      rateEntered: r.rateEntered,
      updatedAt: r.updatedAt.toISOString(),
    })),
  )
}

export async function saveMedicareRateOverrides(
  input: MedicareRateOverrideInput[],
): Promise<{ saved: number }> {
  const { vendor, user } = await requireVendor()
  await requireCanMutate()
  const parsed = medicareRateOverridesSchema.parse(input)
  if (parsed.length === 0) return { saved: 0 }

  try {
    await prisma.$transaction(
      parsed.map((r) => {
        const group = r.group.trim()
        const label = r.label?.trim()
        const data = {
          label: label && label !== group ? label : null,
          code: r.code.trim(),
          medicareRate: Math.max(0, Math.round(r.medicareRate)),
          rateEntered: r.rateEntered !== false,
          note: r.note?.trim() || null,
          updatedBy: user.id,
        }
        return prisma.medicareRateOverride.upsert({
          where: { vendorId_group: { vendorId: vendor.id, group } },
          create: { ...data, vendorId: vendor.id, group },
          update: data,
        })
      }),
    )
    return { saved: parsed.length }
  } catch (err) {
    console.error("[saveMedicareRateOverrides]", err, { vendorId: vendor.id })
    throw new Error("Failed to save the Medicare rate changes")
  }
}

export async function removeMedicareRateOverride(group: string): Promise<void> {
  const { vendor } = await requireVendor()
  await requireCanMutate()
  const parsed = medicareRateOverrideSchema.shape.group.parse(group)
  try {
    await prisma.medicareRateOverride.deleteMany({
      where: { vendorId: vendor.id, group: parsed.trim() },
    })
  } catch (err) {
    console.error("[removeMedicareRateOverride]", err, { vendorId: vendor.id })
    throw new Error("Failed to revert the Medicare rate")
  }
}

export async function resetMedicareRateOverrides(): Promise<{ removed: number }> {
  const { vendor } = await requireVendor()
  await requireCanMutate()
  try {
    const { count } = await prisma.medicareRateOverride.deleteMany({
      where: { vendorId: vendor.id },
    })
    return { removed: count }
  } catch (err) {
    console.error("[resetMedicareRateOverrides]", err, { vendorId: vendor.id })
    throw new Error("Failed to reset the Medicare rates")
  }
}
