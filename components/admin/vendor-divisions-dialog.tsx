"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, Pencil, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import {
  adminCreateVendorDivision,
  adminDeleteVendorDivision,
  adminListVendorDivisions,
  adminRenameVendorDivision,
  type AdminVendorDivisionRow,
} from "@/lib/actions/admin/vendor-divisions"
import type { SafeResult } from "@/lib/actions/safe-result"
import { clientErrorMessage } from "@/lib/action-result"
import { queryKeys } from "@/lib/query-keys"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"

function unwrap<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

interface VendorDivisionsDialogProps {
  vendor: { id: string; name: string } | null
  onOpenChange: (open: boolean) => void
}

export function VendorDivisionsDialog({ vendor, onOpenChange }: VendorDivisionsDialogProps) {
  return (
    <Dialog open={!!vendor} onOpenChange={onOpenChange}>
      <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        {vendor && <VendorDivisionsPanel key={vendor.id} vendor={vendor} />}
      </DialogContent>
    </Dialog>
  )
}

function VendorDivisionsPanel({ vendor }: { vendor: { id: string; name: string } }) {
  const qc = useQueryClient()
  const [name, setName] = useState("")
  const [code, setCode] = useState("")
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<AdminVendorDivisionRow | null>(null)

  const { data: rows = [], isLoading } = useQuery({
    queryKey: queryKeys.admin.vendorDivisions(vendor.id),
    queryFn: () => adminListVendorDivisions(vendor.id),
  })

  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.admin.vendorsBase })
  const onError = (fallback: string) => (err: unknown) =>
    toast.error(clientErrorMessage(err, fallback))

  const createMut = useMutation({
    mutationFn: async (input: { name: string; code: string }) =>
      unwrap(await adminCreateVendorDivision({ vendorId: vendor.id, ...input })),
    onSuccess: (d) => {
      refresh()
      setName("")
      setCode("")
      toast.success(`Division "${d.name}" added`)
    },
    onError: onError("Could not add the division"),
  })

  const renameMut = useMutation({
    mutationFn: async (input: { divisionId: string; name: string }) =>
      unwrap(await adminRenameVendorDivision({ vendorId: vendor.id, ...input })),
    onSuccess: (d) => {
      refresh()
      setRenaming(null)
      toast.success(`Division renamed to "${d.name}"`)
    },
    onError: onError("Could not rename the division"),
  })

  const deleteMut = useMutation({
    mutationFn: async (divisionId: string) =>
      unwrap(await adminDeleteVendorDivision({ vendorId: vendor.id, divisionId })),
    onSuccess: (d) => {
      refresh()
      setDeleting(null)
      toast.success(`Division "${d.name}" deleted`)
    },
    onError: onError("Could not delete the division"),
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>{`${vendor.name} divisions`}</DialogTitle>
        <DialogDescription>
          A contract assigned to a division is visible only to that division&apos;s members.
          Renaming keeps the division and its contracts; a division with contracts, submissions or
          prospective data cannot be deleted.
        </DialogDescription>
      </DialogHeader>

      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim() && code.trim()) createMut.mutate({ name, code })
        }}
      >
        <div className="space-y-1">
          <Label htmlFor={`division-name-${vendor.id}`}>Division name</Label>
          <Input
            id={`division-name-${vendor.id}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`division-code-${vendor.id}`}>Code</Label>
          <Input
            id={`division-code-${vendor.id}`}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={50}
            className="sm:w-36"
          />
        </div>
        <Button type="submit" disabled={createMut.isPending || !name.trim() || !code.trim()}>
          <Plus className="h-4 w-4" /> Add division
        </Button>
      </form>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Code</TableHead>
            <TableHead className="text-right">Members</TableHead>
            <TableHead className="text-right">Contracts</TableHead>
            <TableHead className="w-[96px]" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableRow>
              <TableCell colSpan={5} className="text-center text-muted-foreground">
                Loading...
              </TableCell>
            </TableRow>
          ) : rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="text-center text-muted-foreground">
                No divisions. Every user at this vendor sees every contract.
              </TableCell>
            </TableRow>
          ) : (
            rows.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="font-medium">
                  {renaming?.id === d.id ? (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (renaming.name.trim()) {
                          renameMut.mutate({ divisionId: d.id, name: renaming.name })
                        }
                      }}
                    >
                      <Input
                        value={renaming.name}
                        onChange={(e) => setRenaming({ id: d.id, name: e.target.value })}
                        aria-label={`New name for ${d.name}`}
                        maxLength={100}
                        className="h-8"
                      />
                      <Button
                        type="submit"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label="Save name"
                        disabled={renameMut.isPending || !renaming.name.trim()}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label="Cancel rename"
                        onClick={() => setRenaming(null)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </form>
                  ) : (
                    <span className="flex items-center gap-2">
                      {d.name}
                      {d.isDefault && <Badge variant="outline">Default</Badge>}
                    </span>
                  )}
                </TableCell>
                <TableCell className="tabular-nums text-sm">{d.code}</TableCell>
                <TableCell className="text-right tabular-nums">{d.memberCount}</TableCell>
                <TableCell className="text-right tabular-nums">{d.contractCount}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`Rename ${d.name}`}
                      onClick={() => setRenaming({ id: d.id, name: d.name })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive"
                      aria-label={`Delete ${d.name}`}
                      onClick={() => setDeleting(d)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title="Delete division"
        description={`Delete the division "${deleting?.name ?? ""}" from ${vendor.name}? Its members lose their division assignment.`}
        onConfirm={async () => {
          if (deleting) await deleteMut.mutateAsync(deleting.id).catch(() => undefined)
        }}
        isLoading={deleteMut.isPending}
        variant="destructive"
      />
    </>
  )
}
