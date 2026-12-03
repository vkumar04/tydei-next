"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"
import { computeBundleStatus } from "@/lib/contracts/bundle-compute"
import { reportServerError } from "@/lib/errors/report"
import { humanizeActionError, type SafeResult } from "@/lib/actions/safe-result"
import { validateBundleMembers } from "@/lib/contracts/bundle-member-validation"
import { z } from "zod"

class BundleInputError extends Error {}

async function assertContractsOwnedByFacility(
  facilityId: string,
  contractIds: string[],
): Promise<void> {
  const ids = Array.from(new Set(contractIds.filter(Boolean)))
  if (ids.length === 0) return
  const found = await prisma.contract.findMany({
    where: { id: { in: ids }, ...contractsOwnedByFacility(facilityId) },
    select: { id: true },
  })
  if (found.length !== ids.length) {
    throw new BundleInputError("One or more contracts are not owned by this facility")
  }
}

const bundleModeSchema = z.enum([
  "all_or_nothing",
  "proportional",
  "cross_vendor",
])

const memberInputSchema = z.object({
  contractId: z.string().min(1).optional(),
  vendorId: z.string().min(1).optional(),
  weightPercent: z.number().min(0).max(100).default(0),
  minimumSpend: z.number().min(0).optional(),
  rebateContribution: z.number().min(0).max(100).optional(),
})

const createBundleSchema = z.object({
  primaryContractId: z.string().min(1, "Primary contract is required"),
  complianceMode: bundleModeSchema,
  baseRate: z.number().min(0).max(100).optional(),
  bonusRate: z.number().min(0).max(100).optional(),
  acceleratorMultiplier: z.number().min(0).max(10).optional(),
  facilityBonusRate: z.number().min(0).max(100).optional(),
  effectiveStart: z.string().optional(),
  effectiveEnd: z.string().optional(),
  members: z.array(memberInputSchema).min(1, "At least one member required"),
})

export type CreateBundleInput = z.infer<typeof createBundleSchema>

export async function listBundles() {
  try {
    const { facility } = await requireFacility()
    const bundles = await prisma.tieInBundle.findMany({
      where: {
        primaryContract: {
          OR: [
            { facilityId: facility.id },
            { contractFacilities: { some: { facilityId: facility.id } } },
          ],
        },
      },
      include: {
        primaryContract: {
          select: {
            id: true,
            name: true,
            vendor: { select: { id: true, name: true } },
          },
        },
        _count: { select: { members: true } },
      },
      orderBy: { updatedAt: "desc" },
    })
    return serialize(bundles)
  } catch (err) {
    unstable_rethrow(err)
    console.error("[listBundles]", err)
    throw err
  }
}

export async function getBundle(bundleId: string) {
  try {
    const { facility } = await requireFacility()
    const bundle = await prisma.tieInBundle.findFirst({
      where: {
        id: bundleId,
        primaryContract: contractsOwnedByFacility(facility.id),
      },
      include: {
        primaryContract: {
          select: {
            id: true,
            name: true,
            vendor: { select: { id: true, name: true } },
          },
        },
        members: {
          orderBy: { createdAt: "asc" },
          include: {
            contract: {
              select: {
                id: true,
                name: true,
                vendor: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    })
    if (!bundle) return null
    const status = await computeBundleStatus(prisma, bundleId, facility.id)
    return serialize({ bundle, status })
  } catch (err) {
    unstable_rethrow(err)
    console.error("[getBundle]", err, { bundleId })
    throw err
  }
}

export async function getBundleMembershipsForContract(contractId: string) {
  try {
    const { facility } = await requireFacility()
    const bundles = await prisma.tieInBundle.findMany({
      where: {
        OR: [
          { primaryContractId: contractId },
          { members: { some: { contractId } } },
        ],
        primaryContract: {
          OR: [
            { facilityId: facility.id },
            { contractFacilities: { some: { facilityId: facility.id } } },
          ],
        },
      },
      include: {
        primaryContract: {
          select: {
            id: true,
            name: true,
            vendor: { select: { id: true, name: true } },
          },
        },
        _count: { select: { members: true } },
      },
      orderBy: { updatedAt: "desc" },
    })
    const rows = bundles.map((b) => ({
      ...b,
      role: (b.primaryContractId === contractId ? "primary" : "member") as
        | "primary"
        | "member",
    }))
    return serialize(rows)
  } catch (err) {
    unstable_rethrow(err)
    console.error("[getBundleMembershipsForContract]", err, { contractId })
    throw err
  }
}

function bundleActionError(
  action: string,
  fallback: string,
  err: unknown,
  context: Record<string, unknown>,
): { ok: false; error: string } {
  if (err instanceof BundleInputError) return { ok: false, error: err.message }
  const { errorId } = reportServerError(action, err, context)
  return {
    ok: false,
    error: `${humanizeActionError(err, fallback)} (ref ${errorId})`,
  }
}

function assertValidMembers(
  mode: z.infer<typeof bundleModeSchema>,
  members: ReadonlyArray<z.infer<typeof memberInputSchema>>,
): void {
  const problem = validateBundleMembers(mode, members)
  if (problem) throw new BundleInputError(problem)
}

async function assertVendorsExist(
  members: ReadonlyArray<{ vendorId?: string | null }>,
): Promise<void> {
  const ids = Array.from(
    new Set(members.map((m) => m.vendorId).filter((id): id is string => !!id)),
  )
  if (ids.length === 0) return
  const found = await prisma.vendor.count({ where: { id: { in: ids } } })
  if (found !== ids.length) throw new BundleInputError("Unknown vendor in bundle members")
}

function memberCreateRows(
  mode: z.infer<typeof bundleModeSchema>,
  members: ReadonlyArray<z.infer<typeof memberInputSchema>>,
) {
  const crossVendor = mode === "cross_vendor"
  return members.map((m) => ({
    contractId: crossVendor ? null : (m.contractId ?? null),
    vendorId: crossVendor ? (m.vendorId ?? null) : null,
    weightPercent: mode === "proportional" ? m.weightPercent : 0,
    minimumSpend: m.minimumSpend,
    rebateContribution: crossVendor ? m.rebateContribution : null,
  }))
}

export async function createBundle(
  input: CreateBundleInput,
): Promise<SafeResult<{ id: string }>> {
  try {
    const { facility } = await requireFacility()
    await requireCanMutate()
    const parsed = createBundleSchema.safeParse(input)
    if (!parsed.success) {
      return { ok: false, error: humanizeActionError(parsed.error, "Create bundle") }
    }
    const data = parsed.data
    assertValidMembers(data.complianceMode, data.members)

    await assertContractsOwnedByFacility(facility.id, [
      data.primaryContractId,
      ...data.members.map((m) => m.contractId).filter((id): id is string => !!id),
    ])
    await assertVendorsExist(data.members)

    const existing = await prisma.tieInBundle.findFirst({
      where: {
        primaryContractId: data.primaryContractId,
        primaryContract: contractsOwnedByFacility(facility.id),
      },
      select: { id: true },
    })
    if (existing) {
      return { ok: false, error: "That contract already has a tie-in bundle." }
    }

    const bundle = await prisma.tieInBundle.create({
      data: {
        primaryContractId: data.primaryContractId,
        complianceMode: data.complianceMode,
        baseRate: data.baseRate,
        bonusRate: data.bonusRate,
        acceleratorMultiplier: data.acceleratorMultiplier,
        facilityBonusRate: data.facilityBonusRate,
        effectiveStart: data.effectiveStart
          ? new Date(data.effectiveStart)
          : null,
        effectiveEnd: data.effectiveEnd ? new Date(data.effectiveEnd) : null,
        members: {
          create: memberCreateRows(data.complianceMode, data.members),
        },
      },
      select: { id: true },
    })
    revalidatePath("/dashboard/contracts/bundles")
    return { ok: true, data: { id: bundle.id } }
  } catch (err) {
    unstable_rethrow(err)
    return bundleActionError("createBundle", "Create bundle", err, {
      primaryContractId: input.primaryContractId,
      complianceMode: input.complianceMode,
      memberCount: input.members?.length,
    })
  }
}

const updateBundleSchema = z.object({
  bundleId: z.string().min(1),
  complianceMode: bundleModeSchema.optional(),
  baseRate: z.number().min(0).max(100).nullable().optional(),
  bonusRate: z.number().min(0).max(100).nullable().optional(),
  acceleratorMultiplier: z.number().min(0).max(10).nullable().optional(),
  facilityBonusRate: z.number().min(0).max(100).nullable().optional(),
  effectiveStart: z.string().nullable().optional(),
  effectiveEnd: z.string().nullable().optional(),
  members: z.array(memberInputSchema).min(1, "At least one member required").optional(),
})

export type UpdateBundleInput = z.infer<typeof updateBundleSchema>

function optionalDate(v: string | null | undefined): Date | null | undefined {
  if (v === undefined) return undefined
  return v ? new Date(v) : null
}

export async function updateBundle(
  input: UpdateBundleInput,
): Promise<SafeResult<null>> {
  try {
    const { facility } = await requireFacility()
    await requireCanMutate()
    const parsed = updateBundleSchema.safeParse(input)
    if (!parsed.success) {
      return { ok: false, error: humanizeActionError(parsed.error, "Update bundle") }
    }
    const data = parsed.data
    const ownedWhere = {
      id: data.bundleId,
      primaryContract: contractsOwnedByFacility(facility.id),
    }
    const current = await prisma.tieInBundle.findFirst({
      where: ownedWhere,
      select: {
        complianceMode: true,
        members: {
          select: {
            contractId: true,
            vendorId: true,
            weightPercent: true,
            rebateContribution: true,
            minimumSpend: true,
          },
        },
      },
    })
    if (!current) return { ok: false, error: "Bundle not found" }

    const mode = data.complianceMode ?? current.complianceMode
    if (data.members) {
      assertValidMembers(mode, data.members)
      await assertContractsOwnedByFacility(
        facility.id,
        data.members.map((m) => m.contractId).filter((id): id is string => !!id),
      )
      await assertVendorsExist(data.members)
    } else if (mode !== current.complianceMode) {
      const problem = validateBundleMembers(
        mode,
        current.members.map((m) => ({
          contractId: m.contractId,
          vendorId: m.vendorId,
          weightPercent: Number(m.weightPercent),
          minimumSpend: m.minimumSpend != null ? Number(m.minimumSpend) : null,
          rebateContribution:
            m.rebateContribution != null ? Number(m.rebateContribution) : null,
        })),
      )
      if (problem) {
        return {
          ok: false,
          error: `Changing the mode needs member changes too: ${problem}`,
        }
      }
    }

    const members = data.members
    await prisma.$transaction(async (tx) => {
      await tx.tieInBundle.updateMany({
        where: ownedWhere,
        data: {
          complianceMode: data.complianceMode,
          baseRate: data.baseRate,
          bonusRate: data.bonusRate,
          acceleratorMultiplier: data.acceleratorMultiplier,
          facilityBonusRate: data.facilityBonusRate,
          effectiveStart: optionalDate(data.effectiveStart),
          effectiveEnd: optionalDate(data.effectiveEnd),
        },
      })
      if (members) {
        await tx.tieInBundleMember.deleteMany({ where: { bundleId: data.bundleId } })
        await tx.tieInBundleMember.createMany({
          data: memberCreateRows(mode, members).map((m) => ({
            ...m,
            bundleId: data.bundleId,
          })),
        })
      }
    })
    revalidatePath("/dashboard/contracts/bundles")
    revalidatePath(`/dashboard/contracts/bundles/${data.bundleId}`)
    return { ok: true, data: null }
  } catch (err) {
    unstable_rethrow(err)
    return bundleActionError("updateBundle", "Update bundle", err, {
      bundleId: input.bundleId,
    })
  }
}

export async function deleteBundle(
  bundleId: string,
): Promise<SafeResult<null>> {
  try {
    const { facility } = await requireFacility()
    await requireCanMutate()
    const deleted = await prisma.$transaction(async (tx) => {
      const owned = await tx.tieInBundle.findFirst({
        where: { id: bundleId, primaryContract: contractsOwnedByFacility(facility.id) },
        select: { id: true },
      })
      if (!owned) return false
      await tx.tieInBundleMember.deleteMany({ where: { bundleId: owned.id } })
      await tx.tieInBundle.deleteMany({
        where: { id: owned.id, primaryContract: contractsOwnedByFacility(facility.id) },
      })
      return true
    })
    if (!deleted) return { ok: false, error: "Bundle not found" }
    revalidatePath("/dashboard/contracts/bundles")
    return { ok: true, data: null }
  } catch (err) {
    unstable_rethrow(err)
    return bundleActionError("deleteBundle", "Delete bundle", err, { bundleId })
  }
}
