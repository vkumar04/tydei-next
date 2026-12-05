"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowRight, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import {
  adminDeleteGlobalCategoryMapping,
  adminListGlobalCategoryMappings,
  adminUpsertGlobalCategoryMapping,
  type AdminGlobalCategoryMappingRow,
} from "@/lib/actions/admin/category-mappings"
import type { SafeResult } from "@/lib/actions/safe-result"
import { clientErrorMessage } from "@/lib/action-result"
import { queryKeys } from "@/lib/query-keys"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"

const GLOBAL_MAPPING_DESCRIPTION =
  "A global mapping renames a COG category to a contract category at every facility. A facility's own mapping for the same COG category overrides it. Adding or deleting one changes new imports and matching; existing COG matches and rebate accruals stay as they are until the facility re-runs matching and accruals are recomputed."

function unwrap<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

export function GlobalCategoryMappings({ sharedCategories }: { sharedCategories: string[] }) {
  const qc = useQueryClient()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [search, setSearch] = useState("")
  const [deleting, setDeleting] = useState<AdminGlobalCategoryMappingRow | null>(null)

  const { data: rows = [], isLoading } = useQuery({
    queryKey: queryKeys.admin.globalCategoryMappings(),
    queryFn: () => adminListGlobalCategoryMappings(),
  })

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(
      (r) =>
        r.cogCategory.toLowerCase().includes(q) ||
        (r.contractCategory ?? "").toLowerCase().includes(q),
    )
  }, [rows, search])

  const refresh = () =>
    qc.invalidateQueries({ queryKey: queryKeys.admin.globalCategoryMappings() })

  const upsertMut = useMutation({
    mutationFn: async (input: { cogCategory: string; contractCategory: string }) =>
      unwrap(await adminUpsertGlobalCategoryMapping(input)),
    onSuccess: (data) => {
      refresh()
      setFrom("")
      setTo("")
      toast.success(`"${data.cogCategory}" now maps to "${data.contractCategory}" for every facility`)
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not save the mapping")),
  })

  const deleteMut = useMutation({
    mutationFn: async (id: string) => unwrap(await adminDeleteGlobalCategoryMapping(id)),
    onSuccess: () => {
      refresh()
      setDeleting(null)
      toast.success("Global mapping deleted")
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not delete the mapping")),
  })

  return (
    <>
      <Card>
        <CardHeader className="gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1.5">
            <CardTitle>Global mappings</CardTitle>
            <CardDescription>
              {GLOBAL_MAPPING_DESCRIPTION}
            </CardDescription>
          </div>
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search mappings"
            aria-label="Search global mappings"
            className="w-56"
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="flex flex-col gap-2 md:flex-row md:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              if (from.trim() && to) upsertMut.mutate({ cogCategory: from, contractCategory: to })
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="global-mapping-from">COG category</Label>
              <Input
                id="global-mapping-from"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder="e.g. Ortho Joints"
                className="w-64"
                maxLength={200}
              />
            </div>
            <ArrowRight className="hidden h-4 w-4 text-muted-foreground md:mb-3 md:block" />
            <div className="space-y-1">
              <Label htmlFor="global-mapping-to">Contract category</Label>
              <Select value={to} onValueChange={setTo}>
                <SelectTrigger id="global-mapping-to" className="w-64">
                  <SelectValue placeholder="Pick a shared category" />
                </SelectTrigger>
                <SelectContent>
                  {sharedCategories.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={upsertMut.isPending || !from.trim() || !to}>
              <Plus className="h-4 w-4" /> Add mapping
            </Button>
          </form>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>COG category</TableHead>
                <TableHead>Contract category</TableHead>
                <TableHead className="w-[80px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={3} className="text-center text-muted-foreground">
                    Loading...
                  </TableCell>
                </TableRow>
              ) : visible.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="text-center text-muted-foreground">
                    {rows.length === 0 ? "No global mappings yet." : "No mappings match."}
                  </TableCell>
                </TableRow>
              ) : (
                visible.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.cogCategory}</TableCell>
                    <TableCell>{r.contractCategory ?? "—"}</TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive"
                          aria-label={`Delete mapping for ${r.cogCategory}`}
                          title="Delete"
                          onClick={() => setDeleting(r)}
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
        </CardContent>
      </Card>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title="Delete global mapping"
        description={`Stop mapping "${deleting?.cogCategory ?? ""}" to "${deleting?.contractCategory ?? ""}" at every facility? Facility mappings are not affected.`}
        onConfirm={async () => {
          if (deleting) await deleteMut.mutateAsync(deleting.id).catch(() => undefined)
        }}
        isLoading={deleteMut.isPending}
        variant="destructive"
      />
    </>
  )
}
