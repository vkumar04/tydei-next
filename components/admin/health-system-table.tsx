"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Network, Pencil, Plus, Trash2, X } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { HealthSystemFormDialog } from "./health-system-form-dialog"
import { TenantDeleteDialog } from "./tenant-delete-dialog"
import {
  adminAssignFacilityHealthSystem,
  adminCreateHealthSystem,
  adminDeleteHealthSystem,
  adminGetHealthSystems,
  adminUpdateHealthSystem,
  type AdminHealthSystemRow,
} from "@/lib/actions/admin/health-systems"
import { adminGetFacilityOptions } from "@/lib/actions/admin/facilities"
import type { AdminHealthSystemInput } from "@/lib/validators/admin"
import type { SafeResult } from "@/lib/actions/safe-result"
import { queryKeys } from "@/lib/query-keys"
import { clientErrorMessage } from "@/lib/action-result"
import { healthSystemDeleteBlockedMessage } from "@/lib/admin/health-system-delete"

function unwrapResult<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

interface HealthSystemTableProps {
  initialCreateOpen?: boolean
}

export function HealthSystemTable({ initialCreateOpen = false }: HealthSystemTableProps) {
  const qc = useQueryClient()
  const [createOpen, setCreateOpen] = useState(initialCreateOpen)
  const [editing, setEditing] = useState<AdminHealthSystemRow | null>(null)
  const [deleting, setDeleting] = useState<AdminHealthSystemRow | null>(null)

  const { data: systems, isLoading } = useQuery({
    queryKey: queryKeys.admin.healthSystems(),
    queryFn: () => adminGetHealthSystems(),
  })
  const { data: facilityOptions } = useQuery({
    queryKey: queryKeys.admin.facilityOptions(),
    queryFn: () => adminGetFacilityOptions(),
  })

  const systemByFacility = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of systems ?? []) {
      for (const f of s.facilities) map.set(f.id, s.name)
    }
    return map
  }, [systems])

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: queryKeys.admin.healthSystems() })
    qc.invalidateQueries({ queryKey: queryKeys.admin.facilitiesBase })
  }

  const onError = (fallback: string) => (err: unknown) =>
    toast.error(clientErrorMessage(err, fallback))

  const createMut = useMutation({
    mutationFn: async (input: AdminHealthSystemInput) =>
      unwrapResult(await adminCreateHealthSystem(input)),
    onSuccess: (row) => {
      invalidate()
      setCreateOpen(false)
      toast.success(`Health system "${row.name}" created`)
    },
    onError: onError("Failed to create health system"),
  })

  const updateMut = useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AdminHealthSystemInput }) =>
      unwrapResult(await adminUpdateHealthSystem(id, input)),
    onSuccess: () => {
      invalidate()
      setEditing(null)
      toast.success("Health system updated")
    },
    onError: onError("Failed to update health system"),
  })

  const deleteMut = useMutation({
    mutationFn: async (input: { id: string; confirmName: string }) =>
      unwrapResult(await adminDeleteHealthSystem(input)),
    onSuccess: (row) => {
      invalidate()
      setDeleting(null)
      toast.success(`Health system "${row.name}" deleted`)
    },
    onError: onError("Failed to delete health system"),
  })

  const assignMut = useMutation({
    mutationFn: async (input: { facilityId: string; healthSystemId: string | null }) =>
      unwrapResult(await adminAssignFacilityHealthSystem(input)),
    onSuccess: (r) => {
      invalidate()
      toast.success(r.healthSystemId ? "Facility assigned" : "Facility removed from health system")
      if (r.retainedContractLinks > 0) {
        toast.warning(
          `This facility keeps its ${r.retainedContractLinks} existing contract link${r.retainedContractLinks === 1 ? "" : "s"} from its previous health system. Review those contracts' participating facilities.`,
        )
      }
    },
    onError: onError("Failed to change the facility's health system"),
  })

  return (
    <>
      <div className="flex justify-end">
        <Button size="sm" className="gap-2" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" /> Add Health System
        </Button>
      </div>

      {isLoading ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : !systems || systems.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <Network className="size-8 text-muted-foreground" />
            <p className="font-medium">No health systems yet</p>
            <p className="text-sm text-muted-foreground">
              Create a health system, then assign its facilities to it.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4">
          {systems.map((s) => {
            const assignable = (facilityOptions ?? []).filter(
              (f) => !s.facilities.some((m) => m.id === f.id),
            )
            return (
              <Card key={s.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-4">
                  <div className="space-y-1">
                    <CardTitle className="flex items-center gap-2">
                      {s.name}
                      {s.code ? <Badge variant="outline">{s.code}</Badge> : null}
                    </CardTitle>
                    <CardDescription>
                      {[s.headquarters, s.primaryContactEmail, s.phone, s.website]
                        .filter(Boolean)
                        .join(" · ") || "No contact details"}
                    </CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2"
                      onClick={() => setEditing(s)}
                    >
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive"
                      aria-label={`Delete ${s.name}`}
                      title={
                        s.facilities.length > 0
                          ? "Remove every facility before deleting this health system"
                          : "Delete health system"
                      }
                      onClick={() => setDeleting(s)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm font-medium">
                    Facilities ({s.facilities.length})
                  </p>
                  {s.facilities.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No facilities assigned.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {s.facilities.map((f) => (
                        <Badge key={f.id} variant="secondary" className="gap-1 pr-1">
                          {f.name}
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Remove ${f.name} from ${s.name}`}
                            disabled={assignMut.isPending}
                            onClick={() =>
                              assignMut.mutate({ facilityId: f.id, healthSystemId: null })
                            }
                          >
                            <X className="size-3" />
                          </Button>
                        </Badge>
                      ))}
                    </div>
                  )}
                  <Select
                    value=""
                    onValueChange={(facilityId) =>
                      assignMut.mutate({ facilityId, healthSystemId: s.id })
                    }
                    disabled={assignMut.isPending || assignable.length === 0}
                  >
                    <SelectTrigger className="w-full sm:w-80" aria-label={`Assign a facility to ${s.name}`}>
                      <SelectValue placeholder="Assign a facility…" />
                    </SelectTrigger>
                    <SelectContent>
                      {assignable.map((f) => {
                        const current = systemByFacility.get(f.id)
                        return (
                          <SelectItem key={f.id} value={f.id}>
                            {current ? `${f.name} (move from ${current})` : f.name}
                          </SelectItem>
                        )
                      })}
                    </SelectContent>
                  </Select>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <HealthSystemFormDialog
        key={createOpen ? "create-open" : "create-closed"}
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSubmit={async (d) => {
          try {
            await createMut.mutateAsync(d)
          } catch {}
        }}
        isSubmitting={createMut.isPending}
      />
      <TenantDeleteDialog
        noun="health system"
        target={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        onConfirm={async (input) => {
          try {
            await deleteMut.mutateAsync(input)
          } catch {}
        }}
        isLoading={deleteMut.isPending}
        blockedReason={
          deleting && deleting.facilities.length > 0
            ? healthSystemDeleteBlockedMessage(deleting.name, deleting.facilities.length)
            : null
        }
      />
      {editing && (
        <HealthSystemFormDialog
          key={editing.id}
          healthSystem={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
          onSubmit={async (d) => {
            try {
              await updateMut.mutateAsync({ id: editing.id, input: d })
            } catch {}
          }}
          isSubmitting={updateMut.isPending}
        />
      )}
    </>
  )
}
