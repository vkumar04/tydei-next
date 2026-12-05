"use server"

import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { diffFields } from "@/lib/admin/audit-diff"
import {
  adminAssignFacilityHealthSystemSchema,
  adminDeleteTenantSchema,
  adminHealthSystemSchema,
  type AdminAssignFacilityHealthSystemInput,
  type AdminDeleteTenantInput,
  type AdminHealthSystemInput,
} from "@/lib/validators/admin"
import { confirmsTenantName } from "@/lib/admin/tenant-delete"
import { healthSystemDeleteBlockedMessage } from "@/lib/admin/health-system-delete"

export interface AdminHealthSystemFacility {
  id: string
  name: string
}

export interface AdminHealthSystemRow {
  id: string
  name: string
  code: string | null
  headquarters: string | null
  primaryContactEmail: string | null
  phone: string | null
  website: string | null
  createdAt: string
  facilities: AdminHealthSystemFacility[]
}

type HealthSystemRef = Pick<AdminHealthSystemRow, "id" | "name">

interface FacilityHealthSystemAssignment {
  facilityId: string
  healthSystemId: string | null
  retainedContractLinks: number
}

function duplicateCodeError(err: unknown, code: string | null): unknown {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return new Error(`A health system with code "${code ?? ""}" already exists.`)
  }
  return err
}

export async function adminGetHealthSystems(): Promise<AdminHealthSystemRow[]> {
  await requireAdmin()
  const rows = await prisma.healthSystem.findMany({
    orderBy: { name: "asc" },
    include: {
      facilities: { select: { id: true, name: true }, orderBy: { name: "asc" } },
    },
  })
  return serialize(
    rows.map((h) => ({
      id: h.id,
      name: h.name,
      code: h.code,
      headquarters: h.headquarters,
      primaryContactEmail: h.primaryContactEmail,
      phone: h.phone,
      website: h.website,
      createdAt: h.createdAt.toISOString(),
      facilities: h.facilities,
    })),
  )
}

export async function adminCreateHealthSystem(
  input: AdminHealthSystemInput,
): Promise<SafeResult<HealthSystemRef>> {
  return toSafeResult("adminCreateHealthSystem", { name: input?.name }, async () => {
    const session = await requireAdmin()
    const data = adminHealthSystemSchema.parse(input)
    let created: HealthSystemRef
    try {
      created = await prisma.healthSystem.create({
        data,
        select: { id: true, name: true },
      })
    } catch (err) {
      throw duplicateCodeError(err, data.code)
    }
    await logAudit({
      userId: session.user.id,
      action: "health_system.created",
      entityType: "health_system",
      entityId: created.id,
      metadata: { name: created.name, code: data.code },
    })
    return created
  })
}

export async function adminUpdateHealthSystem(
  id: string,
  input: AdminHealthSystemInput,
): Promise<SafeResult<HealthSystemRef>> {
  return toSafeResult("adminUpdateHealthSystem", { healthSystemId: id }, async () => {
    const session = await requireAdmin()
    const data = adminHealthSystemSchema.parse(input)
    const before = await prisma.healthSystem.findUnique({
      where: { id },
      select: {
        name: true,
        code: true,
        headquarters: true,
        primaryContactEmail: true,
        phone: true,
        website: true,
      },
    })
    if (!before) throw new Error("Health system not found")
    let updated: HealthSystemRef
    try {
      updated = await prisma.healthSystem.update({
        where: { id },
        data,
        select: { id: true, name: true },
      })
    } catch (err) {
      throw duplicateCodeError(err, data.code)
    }
    await logAudit({
      userId: session.user.id,
      action: "health_system.updated",
      entityType: "health_system",
      entityId: id,
      metadata: { name: updated.name, changes: diffFields(before, data) },
    })
    return updated
  })
}

export async function adminAssignFacilityHealthSystem(
  input: AdminAssignFacilityHealthSystemInput,
): Promise<SafeResult<FacilityHealthSystemAssignment>> {
  return toSafeResult(
    "adminAssignFacilityHealthSystem",
    { facilityId: input?.facilityId, healthSystemId: input?.healthSystemId },
    async () => {
      const session = await requireAdmin()
      const { facilityId, healthSystemId } =
        adminAssignFacilityHealthSystemSchema.parse(input)

      const result = await prisma.$transaction(async (tx) => {
        const facility = await tx.facility.findUnique({
          where: { id: facilityId },
          select: {
            name: true,
            healthSystemId: true,
            healthSystem: { select: { name: true } },
          },
        })
        if (!facility) throw new Error("Facility not found")

        let target: { id: string; name: string } | null = null
        if (healthSystemId) {
          target = await tx.healthSystem.findUnique({
            where: { id: healthSystemId },
            select: { id: true, name: true },
          })
          if (!target) throw new Error("Health system not found")
        }

        const moved = facility.healthSystemId !== healthSystemId
        if (moved) {
          await tx.facility.update({
            where: { id: facilityId },
            data: { healthSystemId },
          })
        }
        const retainedContractLinks =
          moved && facility.healthSystemId !== null
            ? await tx.contract.count({
                where: {
                  OR: [{ facilityId }, { contractFacilities: { some: { facilityId } } }],
                },
              })
            : 0
        return { facility, target, retainedContractLinks }
      })

      if (result.facility.healthSystemId !== healthSystemId) {
        await logAudit({
          userId: session.user.id,
          action: "facility.health_system_changed",
          entityType: "facility",
          entityId: facilityId,
          metadata: {
            name: result.facility.name,
            from: {
              id: result.facility.healthSystemId,
              name: result.facility.healthSystem?.name ?? null,
            },
            to: { id: result.target?.id ?? null, name: result.target?.name ?? null },
            retainedContractLinks: result.retainedContractLinks,
          },
        })
      }

      return { facilityId, healthSystemId, retainedContractLinks: result.retainedContractLinks }
    },
  )
}

export async function adminDeleteHealthSystem(
  input: AdminDeleteTenantInput,
): Promise<SafeResult<HealthSystemRef>> {
  return toSafeResult("adminDeleteHealthSystem", { healthSystemId: input?.id }, async () => {
    const session = await requireAdmin()
    const { id, confirmName } = adminDeleteTenantSchema.parse(input)

    const removed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM health_system WHERE id = ${id} FOR UPDATE`
      const system = await tx.healthSystem.findUnique({
        where: { id },
        select: { id: true, name: true, code: true, _count: { select: { facilities: true } } },
      })
      if (!system) throw new Error("Health system not found")
      if (!confirmsTenantName(system.name, confirmName)) {
        throw new Error(
          `Deletion not confirmed: type the health system name "${system.name}" exactly to delete it.`,
        )
      }
      if (system._count.facilities > 0) {
        throw new Error(healthSystemDeleteBlockedMessage(system.name, system._count.facilities))
      }
      await tx.healthSystem.delete({ where: { id } })
      return system
    })

    await logAudit({
      userId: session.user.id,
      action: "health_system.deleted",
      entityType: "health_system",
      entityId: removed.id,
      metadata: { name: removed.name, code: removed.code },
    })
    return { id: removed.id, name: removed.name }
  })
}
