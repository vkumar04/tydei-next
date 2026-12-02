"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { settingsQueries } from "@/hooks/settings-queries"
import { vendorSettingsQueries } from "@/hooks/vendor-settings-queries"
import {
  sendConnectionInvite,
  acceptConnection,
  rejectConnection,
  removeConnection,
} from "@/lib/actions/connections"
import {
  setConnectionMode,
  setConnectionAutoActivate,
  setVendorOperatingMode,
} from "@/lib/actions/connection-mode"
import type { ConnectionStatus, ConnectionMode } from "@/lib/generated/prisma/client"

export function useConnections(
  entityId: string,
  type: "facility" | "vendor",
  status?: ConnectionStatus
) {
  return useQuery(settingsQueries.connections(entityId, type, status))
}

export function useSendConnectionInvite(entityId: string) {
  return useToastMutation(
    (input: { toEmail: string; toName: string; toId?: string; message?: string }) =>
      sendConnectionInvite(input),
    { invalidate: [queryKeys.settings.connections(entityId)] },
  )
}

export function useAcceptConnection(entityId: string) {
  return useToastMutation(
    (connectionId: string) => acceptConnection(connectionId),
    { invalidate: [queryKeys.settings.connections(entityId)] },
  )
}

export function useRejectConnection(entityId: string) {
  return useToastMutation(
    (connectionId: string) => rejectConnection(connectionId),
    { invalidate: [queryKeys.settings.connections(entityId)] },
  )
}

export function useRemoveConnection(entityId: string) {
  return useToastMutation(
    (connectionId: string) => removeConnection(connectionId),
    { invalidate: [queryKeys.settings.connections(entityId)] },
  )
}

export function useSetConnectionMode(entityId: string) {
  return useToastMutation(
    ({ connectionId, mode }: { connectionId: string; mode: ConnectionMode }) =>
      setConnectionMode(connectionId, mode),
    { invalidate: [queryKeys.settings.connections(entityId)] },
  )
}

export function useVendorOperatingMode(vendorId: string) {
  return useQuery(vendorSettingsQueries.vendorOperatingMode(vendorId))
}

export function useSetVendorOperatingMode(vendorId: string) {
  return useToastMutation(
    (mode: ConnectionMode) => setVendorOperatingMode(mode),
    { invalidate: [queryKeys.settings.vendorOperatingMode(vendorId)] },
  )
}

export function useSetConnectionAutoActivate(entityId: string) {
  return useToastMutation(
    ({ connectionId, enabled }: { connectionId: string; enabled: boolean }) =>
      setConnectionAutoActivate(connectionId, enabled),
    { invalidate: [queryKeys.settings.connections(entityId)] },
  )
}
