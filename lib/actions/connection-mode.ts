"use server"

import { prisma } from "@/lib/db"
import { requireFacility, requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import type { ConnectionMode } from "@/lib/generated/prisma/client"

export async function setConnectionMode(
  connectionId: string,
  mode: ConnectionMode,
): Promise<{ id: string; mode: ConnectionMode }> {
  await requireCan("settings.manage")
  const { vendor } = await requireVendor()

  const result = await prisma.connection.updateMany({
    where: { id: connectionId, vendorId: vendor.id },
    data: { mode },
  })
  if (result.count === 0) throw new Error("Connection not found")
  return { id: connectionId, mode }
}

export async function getVendorOperatingMode(): Promise<ConnectionMode | null> {
  const { vendor } = await requireVendor()
  const row = await prisma.vendor.findUnique({
    where: { id: vendor.id },
    select: { defaultMode: true },
  })
  return row?.defaultMode ?? null
}

export async function setVendorOperatingMode(
  mode: ConnectionMode,
): Promise<{ mode: ConnectionMode }> {
  await requireCan("settings.manage")
  const { vendor } = await requireVendor()
  await prisma.vendor.update({
    where: { id: vendor.id },
    data: { defaultMode: mode },
  })
  return { mode }
}

export async function setConnectionAutoActivate(
  connectionId: string,
  enabled: boolean,
): Promise<{ id: string; autoActivateContracts: boolean }> {
  await requireCan("settings.manage")
  const { facility, user } = await requireFacility()

  const result = await prisma.connection.updateMany({
    where: { id: connectionId, facilityId: facility.id },
    data: { autoActivateContracts: enabled },
  })
  if (result.count === 0) throw new Error("Connection not found")

  await logAudit({
    userId: user.id,
    action: enabled
      ? "connection.auto_activate.granted"
      : "connection.auto_activate.revoked",
    entityType: "connection",
    entityId: connectionId,
    metadata: { facilityId: facility.id },
  })

  return { id: connectionId, autoActivateContracts: enabled }
}
