import type {
  ConnectionMode,
  ConnectionStatus,
} from "@/lib/generated/prisma/enums"
import { prisma } from "@/lib/db"

export type OperatingModeSource =
  | "connection"
  | "vendorDefault"
  | "derived"

export interface ResolvedOperatingMode {
  mode: ConnectionMode
  source: OperatingModeSource
  hasConnectionForFacility: boolean
  connectionStatus: ConnectionStatus | null
  autoActivateGranted: boolean
}

export async function resolveOperatingMode(input: {
  vendorId: string
  facilityId?: string | null
}): Promise<ResolvedOperatingMode> {
  const { vendorId, facilityId } = input

  const [pairConnection, vendor, acceptedTwoWay] = await Promise.all([
    facilityId
      ? prisma.connection.findFirst({
          where: { vendorId, facilityId },
          select: { mode: true, status: true, autoActivateContracts: true },
        })
      : Promise.resolve(null),
    prisma.vendor.findUnique({
      where: { id: vendorId },
      select: { defaultMode: true },
    }),
    prisma.connection.findFirst({
      where: { vendorId, status: "accepted", mode: "two_way" },
      select: { id: true },
    }),
  ])

  if (pairConnection) {
    return {
      mode: pairConnection.mode,
      source: "connection",
      hasConnectionForFacility: true,
      connectionStatus: pairConnection.status,
      autoActivateGranted: pairConnection.autoActivateContracts,
    }
  }

  if (vendor?.defaultMode) {
    return {
      mode: vendor.defaultMode,
      source: "vendorDefault",
      hasConnectionForFacility: false,
      connectionStatus: null,
      autoActivateGranted: false,
    }
  }

  return {
    mode: acceptedTwoWay ? "two_way" : "one_way",
    source: "derived",
    hasConnectionForFacility: false,
    connectionStatus: null,
    autoActivateGranted: false,
  }
}

export function canAutoActivate(
  resolved: ResolvedOperatingMode,
  facilityId: string | null | undefined,
): boolean {
  if (!facilityId) return true
  return (
    resolved.hasConnectionForFacility &&
    resolved.connectionStatus === "accepted" &&
    resolved.autoActivateGranted
  )
}
