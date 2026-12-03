"use server"

import { z } from "zod"
import { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import { unstable_rethrow } from "next/navigation"
import { divisionInputSchema } from "@/lib/validators/divisions"
import { assertDivisionsDeletable } from "@/lib/divisions/delete-guard"
import {
  actionOk,
  failAction,
  UserFacingError,
  type ActionResult,
} from "@/lib/action-result"

export interface DivisionMemberUser {
  id: string
  name: string
  email: string
}

export interface DivisionWithMembers {
  id: string
  name: string
  code: string
  categories: string[]
  isDefault: boolean
  members: DivisionMemberUser[]
}

const idSchema = z.string().min(1)

export async function getVendorDivisionsWithMembers(): Promise<DivisionWithMembers[]> {
  let vendorId: string | undefined
  try {
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const divisions = await prisma.vendorDivision.findMany({
      where: { vendorId: vendor.id },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        code: true,
        categories: true,
        isDefault: true,
        members: {
          select: {
            user: { select: { id: true, name: true, email: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    })

    const rows: DivisionWithMembers[] = divisions.map((d) => ({
      id: d.id,
      name: d.name,
      code: d.code,
      categories: d.categories,
      isDefault: d.isDefault,
      members: d.members.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
      })),
    }))

    return serialize(rows)
  } catch (err) {
    console.error("[getVendorDivisionsWithMembers]", err, { vendorId })
    throw err
  }
}

export async function getAttachableVendorUsers(): Promise<DivisionMemberUser[]> {
  let vendorId: string | undefined
  try {
    const { vendor } = await requireVendor()
    vendorId = vendor.id
    if (!vendor.organizationId) return []

    const members = await prisma.member.findMany({
      where: { organizationId: vendor.organizationId },
      select: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    })

    const seen = new Set<string>()
    const users: DivisionMemberUser[] = []
    for (const m of members) {
      if (seen.has(m.user.id)) continue
      seen.add(m.user.id)
      users.push({ id: m.user.id, name: m.user.name, email: m.user.email })
    }

    return serialize(users)
  } catch (err) {
    console.error("[getAttachableVendorUsers]", err, { vendorId })
    throw err
  }
}

export async function createVendorDivision(input: {
  name: string
  code: string
  categories?: string[]
}): Promise<ActionResult<DivisionWithMembers>> {
  let vendorId: string | undefined
  try {
    await requireCan("members.manage")
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const parsed = divisionInputSchema.parse(input)

    const created = await prisma.vendorDivision.create({
      data: {
        vendorId: vendor.id,
        name: parsed.name,
        code: parsed.code,
        categories: parsed.categories ?? [],
      },
      select: { id: true, name: true, code: true, categories: true, isDefault: true },
    })

    return actionOk(serialize({ ...created, members: [] }))
  } catch (err) {
    unstable_rethrow(err)
    return failAction(
      "[createVendorDivision]",
      duplicateCodeError(err, input.code),
      "Could not create the division.",
      { vendorId },
    )
  }
}

export async function updateVendorDivision(input: {
  id: string
  name: string
  code: string
  categories?: string[]
}): Promise<ActionResult<DivisionWithMembers>> {
  let vendorId: string | undefined
  try {
    await requireCan("members.manage")
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const id = idSchema.parse(input.id)
    const parsed = divisionInputSchema.parse(input)

    const result = await prisma.vendorDivision.updateMany({
      where: { id, vendorId: vendor.id },
      data: {
        name: parsed.name,
        code: parsed.code,
        categories: parsed.categories ?? [],
      },
    })
    if (result.count === 0) {
      throw new UserFacingError("Division not found")
    }

    const updated = await prisma.vendorDivision.findFirstOrThrow({
      where: { id, vendorId: vendor.id },
      select: {
        id: true,
        name: true,
        code: true,
        categories: true,
        isDefault: true,
        members: {
          select: { user: { select: { id: true, name: true, email: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    })

    return actionOk(serialize({
      id: updated.id,
      name: updated.name,
      code: updated.code,
      categories: updated.categories,
      isDefault: updated.isDefault,
      members: updated.members.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
      })),
    }))
  } catch (err) {
    unstable_rethrow(err)
    return failAction(
      "[updateVendorDivision]",
      duplicateCodeError(err, input.code),
      "Could not update the division.",
      { vendorId },
    )
  }
}

export async function deleteVendorDivision(id: string): Promise<ActionResult<null>> {
  let vendorId: string | undefined
  try {
    await requireCan("members.manage")
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const divisionId = idSchema.parse(id)

    const result = await prisma.$transaction(async (tx) => {
      await assertDivisionsDeletable(tx, vendor.id, [divisionId])
      return tx.vendorDivision.deleteMany({
        where: { id: divisionId, vendorId: vendor.id },
      })
    })
    if (result.count === 0) {
      throw new UserFacingError("Division not found")
    }
    return actionOk(null)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[deleteVendorDivision]", err, "Could not delete the division.", {
      vendorId,
    })
  }
}

export async function attachUserToDivision(
  divisionId: string,
  userId: string,
): Promise<ActionResult<null>> {
  let vendorId: string | undefined
  try {
    await requireCan("members.manage")
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const divId = idSchema.parse(divisionId)
    const uId = idSchema.parse(userId)

    await prisma.$transaction(async (tx) => {
      const division = await tx.vendorDivision.findFirst({
        where: { id: divId, vendorId: vendor.id },
        select: { id: true },
      })
      if (!division) throw new UserFacingError("Division not found")

      if (!vendor.organizationId) {
        throw new UserFacingError("Your vendor has no organization yet.")
      }
      const member = await tx.member.findFirst({
        where: { userId: uId, organizationId: vendor.organizationId },
        select: { id: true },
      })
      if (!member) {
        throw new UserFacingError("User is not a member of your organization")
      }

      await tx.divisionMember.upsert({
        where: { divisionId_userId: { divisionId: divId, userId: uId } },
        create: { divisionId: divId, userId: uId },
        update: {},
      })
    })
    return actionOk(null)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[attachUserToDivision]", err, "Could not add the user to the division.", {
      vendorId,
      divisionId,
      userId,
    })
  }
}

export async function detachUserFromDivision(
  divisionId: string,
  userId: string,
): Promise<ActionResult<null>> {
  let vendorId: string | undefined
  try {
    await requireCan("members.manage")
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const divId = idSchema.parse(divisionId)
    const uId = idSchema.parse(userId)

    await prisma.$transaction(async (tx) => {
      const division = await tx.vendorDivision.findFirst({
        where: { id: divId, vendorId: vendor.id },
        select: { id: true },
      })
      if (!division) throw new UserFacingError("Division not found")

      await tx.divisionMember.deleteMany({
        where: { divisionId: divId, userId: uId },
      })
    })
    return actionOk(null)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[detachUserFromDivision]", err, "Could not remove the user from the division.", {
      vendorId,
      divisionId,
      userId,
    })
  }
}

function duplicateCodeError(err: unknown, code: string): unknown {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    return new UserFacingError(
      `A division with code "${code}" already exists in your organization.`,
    )
  }
  return err
}
