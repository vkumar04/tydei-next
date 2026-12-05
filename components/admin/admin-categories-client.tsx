"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpCircle, GitMerge, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import {
  adminCreateCategory,
  adminDeleteCategory,
  adminListCategories,
  mergeCategoryIntoGlobal,
  promoteCategoryToGlobal,
  type AdminCategoryRow,
} from "@/lib/actions/admin/categories"
import { queryKeys } from "@/lib/query-keys"
import { categoryAlreadyExistsMessage } from "@/lib/categories/duplicate-message"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { GlobalCategoryMappings } from "@/components/admin/global-category-mappings"

type Scope = "all" | "global" | "private"

export function AdminCategoriesClient() {
  const qc = useQueryClient()
  const [scope, setScope] = useState<Scope>("all")
  const [search, setSearch] = useState("")
  const [newName, setNewName] = useState("")
  const [mergeSource, setMergeSource] = useState<AdminCategoryRow | null>(null)
  const [mergeTargetId, setMergeTargetId] = useState<string>("")
  const [pendingDelete, setPendingDelete] = useState<AdminCategoryRow | null>(null)

  const { data: rows = [], isLoading } = useQuery({
    queryKey: queryKeys.admin.categories(),
    queryFn: () => adminListCategories(),
  })

  const globals = useMemo(() => rows.filter((r) => r.facilityId === null), [rows])
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (scope === "global" && r.facilityId !== null) return false
      if (scope === "private" && r.facilityId === null) return false
      return !q || r.name.toLowerCase().includes(q) || (r.facilityName ?? "").toLowerCase().includes(q)
    })
  }, [rows, scope, search])

  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.admin.categories() })

  const createMut = useMutation({
    mutationFn: async (name: string) => {
      const res = await adminCreateCategory({ name })
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    onSuccess: (data, requested) => {
      refresh()
      setNewName("")
      if (data.existed) {
        toast.info(categoryAlreadyExistsMessage(requested, data.name))
      } else {
        toast.success(`Created "${data.name}"`)
      }
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not save the category")),
  })

  const promoteMut = useMutation({
    mutationFn: async (row: AdminCategoryRow) => {
      const res = await promoteCategoryToGlobal(row.id)
      return { row, res }
    },
    onSuccess: ({ row, res }) => {
      if (res.ok) {
        refresh()
        toast.success(`"${res.data.name}" is now shared`)
        return
      }
      toast.error(res.error)
      const clashId = res.code?.startsWith("GLOBAL_EXISTS:") ? res.code.slice("GLOBAL_EXISTS:".length) : null
      if (clashId) {
        setMergeSource(row)
        setMergeTargetId(clashId)
      }
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not update the category")),
  })

  const mergeMut = useMutation({
    mutationFn: async ({ sourceId, targetId }: { sourceId: string; targetId: string }) => {
      const res = await mergeCategoryIntoGlobal(sourceId, targetId)
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    onSuccess: (data) => {
      refresh()
      setMergeSource(null)
      setMergeTargetId("")
      toast.success(
        `Merged. ${data.contractsRepointed + data.contractLinksRepointed} contract reference(s) moved.`,
      )
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not merge the categories")),
  })

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const res = await adminDeleteCategory(id)
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    onSuccess: () => {
      refresh()
      toast.success("Category deleted")
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not delete the category")),
  })

  const sharedNames = useMemo(() => globals.map((g) => g.name), [globals])

  return (
    <Tabs defaultValue="categories" className="w-full">
      <TabsList>
        <TabsTrigger value="categories">Categories</TabsTrigger>
        <TabsTrigger value="global-mappings">Global mappings</TabsTrigger>
      </TabsList>
      <TabsContent value="global-mappings" className="mt-4">
        <GlobalCategoryMappings sharedCategories={sharedNames} />
      </TabsContent>
      <TabsContent value="categories" className="mt-4">
        <Card>
          <CardHeader className="gap-3 md:flex-row md:items-center md:justify-between">
            <CardTitle>All categories</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or facility"
                aria-label="Search categories"
                className="w-56"
              />
              <Select value={scope} onValueChange={(v) => setScope(v as Scope)}>
                <SelectTrigger className="w-40" aria-label="Filter by scope">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="global">Shared only</SelectItem>
                  <SelectItem value="private">Facility only</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (newName.trim()) createMut.mutate(newName)
              }}
            >
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New shared category name"
                aria-label="New shared category name"
                className="max-w-sm"
              />
              <Button type="submit" disabled={createMut.isPending || !newName.trim()}>
                <Plus className="h-4 w-4" /> Add shared
              </Button>
            </form>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Contracts</TableHead>
                  <TableHead className="w-[140px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground">Loading...</TableCell>
                  </TableRow>
                ) : visible.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground">No categories match.</TableCell>
                  </TableRow>
                ) : (
                  visible.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{r.name}</TableCell>
                      <TableCell>
                        {r.facilityId === null ? (
                          <Badge variant="outline">Shared</Badge>
                        ) : (
                          <Badge variant="secondary">{r.facilityName ?? "Facility"}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums">{r.contractCount}</TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {r.facilityId !== null && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                aria-label={`Promote ${r.name} to shared`}
                                title="Promote to shared"
                                disabled={promoteMut.isPending}
                                onClick={() => promoteMut.mutate(r)}
                              >
                                <ArrowUpCircle className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                aria-label={`Merge ${r.name} into a shared category`}
                                title="Merge into shared"
                                onClick={() => {
                                  setMergeSource(r)
                                  setMergeTargetId("")
                                }}
                              >
                                <GitMerge className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive"
                            aria-label={`Delete ${r.name}`}
                            title="Delete"
                            disabled={deleteMut.isPending}
                            onClick={() => setPendingDelete(r)}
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

        <Dialog open={mergeSource !== null} onOpenChange={(o) => { if (!o) setMergeSource(null) }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Merge into a shared category</DialogTitle>
              <DialogDescription>
                Contracts using &quot;{mergeSource?.name}&quot; will point at the shared category, and &quot;{mergeSource?.name}&quot; will be removed.
              </DialogDescription>
            </DialogHeader>
            <Select value={mergeTargetId} onValueChange={setMergeTargetId}>
              <SelectTrigger aria-label="Shared category to merge into">
                <SelectValue placeholder="Pick a shared category" />
              </SelectTrigger>
              <SelectContent>
                {globals.map((g) => (
                  <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <DialogFooter>
              <Button variant="outline" onClick={() => setMergeSource(null)}>Cancel</Button>
              <Button
                disabled={!mergeSource || !mergeTargetId || mergeMut.isPending}
                onClick={() => {
                  if (mergeSource && mergeTargetId) {
                    mergeMut.mutate({ sourceId: mergeSource.id, targetId: mergeTargetId })
                  }
                }}
              >
                Merge
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={pendingDelete !== null}
          onOpenChange={(open) => {
            if (!open) setPendingDelete(null)
          }}
          title="Delete category"
          description={
            pendingDelete
              ? `Delete ${pendingDelete.facilityId ? "" : "shared "}category "${pendingDelete.name}"${
                  pendingDelete.facilityName ? ` (${pendingDelete.facilityName})` : ""
                }? This cannot be undone.`
              : ""
          }
          onConfirm={() => {
            if (!pendingDelete) return
            deleteMut.mutate(pendingDelete.id, {
              onSettled: () => setPendingDelete(null),
            })
          }}
          isLoading={deleteMut.isPending}
          variant="destructive"
        />
      </TabsContent>
    </Tabs>
  )
}
