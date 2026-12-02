"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCan, getCurrentAccessContext } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"

export interface AssignmentFacility {
  id: string
  name: string
}

export interface FacilityAssignmentUserRow {
  userId: string
  name: string
  email: string
  assignedFacilityIds: string[]
}

export interface FacilityAssignmentMatrix {
  facilities: AssignmentFacility[]
  users: FacilityAssignmentUserRow[]
}

const idSchema = z.string().min(1)

async function enterpriseFacilityIds(
  homeFacilityId: string,
  healthSystemId: string | null,
): Promise<string[]> {
  if (!healthSystemId) return [homeFacilityId]
  const facilities = await prisma.facility.findMany({
    where: { healthSystemId },
    select: { id: true },
  })
  const ids = new Set(facilities.map((f) => f.id))
  ids.add(homeFacilityId)
  return [...ids]
}

export async function getFacilityAssignments(): Promise<FacilityAssignmentMatrix> {
  let facilityId: string | undefined
  try {
    const { facility } = await requireFacility()
    facilityId = facility.id

    const universeIds = await enterpriseFacilityIds(facility.id, facility.healthSystemId)

    const [facilities, members] = await Promise.all([
      prisma.facility.findMany({
        where: { id: { in: universeIds } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      facility.organizationId
        ? prisma.member.findMany({
            where: { organizationId: facility.organizationId },
            select: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  facilityAssignments: {
                    where: { facilityId: { in: universeIds } },
                    select: { facilityId: true },
                  },
                },
              },
            },
            orderBy: { createdAt: "asc" },
          })
        : Promise.resolve([]),
    ])

    const seen = new Set<string>()
    const users: FacilityAssignmentUserRow[] = []
    for (const m of members) {
      if (seen.has(m.user.id)) continue
      seen.add(m.user.id)
      users.push({
        userId: m.user.id,
        name: m.user.name,
        email: m.user.email,
        assignedFacilityIds: m.user.facilityAssignments.map((a) => a.facilityId),
      })
    }

    return serialize({ facilities, users })
  } catch (err) {
    console.error("[getFacilityAssignments]", err, { facilityId })
    throw err
  }
}

export async function getCallerFacilityIds(): Promise<string[]> {
  let facilityId: string | undefined
  try {
    const session = await requireFacility()
    const { facility } = session
    facilityId = facility.id

    const ctx = await getCurrentAccessContext()
    const isEnterprise = ctx?.tier === "super"

    if (isEnterprise) {
      return enterpriseFacilityIds(facility.id, facility.healthSystemId)
    }

    const universeIds = await enterpriseFacilityIds(facility.id, facility.healthSystemId)
    const assignments = await prisma.facilityAssignment.findMany({
      where: { userId: session.user.id, facilityId: { in: universeIds } },
      select: { facilityId: true },
    })
    const ids = new Set(assignments.map((a) => a.facilityId))
    ids.add(facility.id)
    return [...ids]
  } catch (err) {
    console.error("[getCallerFacilityIds]", err, { facilityId })
    throw err
  }
}

export async function assignFacilityToUser(
  userId: string,
  targetFacilityId: string,
): Promise<void> {
  let facilityId: string | undefined
  try {
    await requireCan("members.manage")
    const { facility } = await requireFacility()
    facilityId = facility.id

    const uId = idSchema.parse(userId)
    const targetId = idSchema.parse(targetFacilityId)

    await prisma.$transaction(async (tx) => {
      const universeIds = await enterpriseFacilityIds(
        facility.id,
        facility.healthSystemId,
      )
      if (!universeIds.includes(targetId)) {
        throw new Error("Facility is not within your health system")
      }

      if (!facility.organizationId) {
        throw new Error("Facility has no organization")
      }
      const member = await tx.member.findFirst({
        where: { userId: uId, organizationId: facility.organizationId },
        select: { id: true },
      })
      if (!member) {
        throw new Error("User is not a member of your organization")
      }

      await tx.facilityAssignment.upsert({
        where: { userId_facilityId: { userId: uId, facilityId: targetId } },
        create: { userId: uId, facilityId: targetId },
        update: {},
      })
    })
  } catch (err) {
    console.error("[assignFacilityToUser]", err, {
      facilityId,
      userId,
      targetFacilityId,
    })
    throw err
  }
}

export async function unassignFacilityFromUser(
  userId: string,
  targetFacilityId: string,
): Promise<void> {
  let facilityId: string | undefined
  try {
    await requireCan("members.manage")
    const { facility } = await requireFacility()
    facilityId = facility.id

    const uId = idSchema.parse(userId)
    const targetId = idSchema.parse(targetFacilityId)

    await prisma.$transaction(async (tx) => {
      const universeIds = await enterpriseFacilityIds(
        facility.id,
        facility.healthSystemId,
      )
      if (!universeIds.includes(targetId)) {
        throw new Error("Facility is not within your health system")
      }

      if (!facility.organizationId) {
        throw new Error("Facility has no organization")
      }
      const member = await tx.member.findFirst({
        where: { userId: uId, organizationId: facility.organizationId },
        select: { id: true },
      })
      if (!member) {
        throw new Error("User is not a member of your organization")
      }

      await tx.facilityAssignment.deleteMany({
        where: { userId: uId, facilityId: targetId },
      })
    })
  } catch (err) {
    console.error("[unassignFacilityFromUser]", err, {
      facilityId,
      userId,
      targetFacilityId,
    })
    throw err
  }
}
