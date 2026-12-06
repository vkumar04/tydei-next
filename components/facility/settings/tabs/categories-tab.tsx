"use client"

// read-only-guard-skip: rendered only in the organization settings tabs, shown only with settings.view (super tier)

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { Plus, Pencil, Trash2, Tag, FolderTree } from "lucide-react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { getCategories, createCategory, updateCategory, deleteCategory } from "@/lib/actions/categories"
import { queryKeys } from "@/lib/query-keys"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"

export function CategoriesTab() {
  const [addOpen, setAddOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")

  const qc = useQueryClient()
  const { data: categories, isLoading } = useQuery({
    queryKey: queryKeys.categories.all,
    queryFn: () => getCategories(),
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: queryKeys.categories.all })

  const createMut = useMutation({
    mutationFn: async (input: { name: string; description?: string }) => {
      const res = await createCategory(input)
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    onSuccess: (data) => {
      invalidate()
      toast.success(data.existed ? `"${data.name}" already exists` : "Category created")
      closeDialog()
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not save the category")),
  })

  const updateMut = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: { name: string; description?: string } }) => {
      const res = await updateCategory(id, data)
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    onSuccess: () => { invalidate(); toast.success("Category updated"); closeDialog() },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not update the category")),
  })

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const res = await deleteCategory(id)
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    onSuccess: () => { invalidate(); setPendingDelete(null); toast.success("Category deleted") },
    onError: (err) => toast.error(clientErrorMessage(err, "Could not delete the category")),
  })

  function closeDialog() {
    setAddOpen(false)
    setEditId(null)
    setName("")
    setDescription("")
  }

  function openEdit(c: { id: string; name: string }) {
    setEditId(c.id)
    setName(c.name)
    setDescription("")
    setAddOpen(true)
  }

  function handleSave() {
    if (!name.trim()) { toast.error("Category name is required"); return }
    if (editId) {
      updateMut.mutate({ id: editId, data: { name, description: description || undefined } })
    } else {
      createMut.mutate({ name, description: description || undefined })
    }
  }

  const cats = categories ?? []

  return (
    <>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <FolderTree className="h-5 w-5" /> Product Categories
            </CardTitle>
            <CardDescription>Categories you add are private to your facility. Shared categories are managed by an administrator.</CardDescription>
          </div>
          <Button onClick={() => { closeDialog(); setAddOpen(true) }}>
            <Plus className="h-4 w-4" /> Add Category
          </Button>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">Loading...</TableCell></TableRow>
              ) : cats.length === 0 ? (
                <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">No categories yet. Add your first category.</TableCell></TableRow>
              ) : cats.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Tag className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="font-medium">{c.name}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={c.isGlobal ? "outline" : "secondary"}>{c.isGlobal ? "Shared" : "Your facility"}</Badge>
                  </TableCell>
                  <TableCell>
                    {c.isGlobal ? null : (
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Edit ${c.name}`} onClick={() => openEdit(c)}><Pencil className="h-3 w-3" /></Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label={`Delete ${c.name}`} disabled={deleteMut.isPending} onClick={() => setPendingDelete({ id: c.id, name: c.name })}><Trash2 className="h-3 w-3" /></Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={addOpen} onOpenChange={(o) => { if (!o) closeDialog() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editId ? "Edit Category" : "Add Category"}</DialogTitle>
            <DialogDescription>Enter category details</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>Name *</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Orthopedics" /></div>
            <div className="space-y-1"><Label>Description</Label><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional description" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>Cancel</Button>
            <Button onClick={handleSave} disabled={createMut.isPending || updateMut.isPending}>
              {editId ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => { if (!open) setPendingDelete(null) }}
        title="Delete category"
        description={pendingDelete ? `Delete "${pendingDelete.name}"? This can't be undone. Categories used by a contract can't be deleted.` : ""}
        onConfirm={() => { if (pendingDelete) deleteMut.mutate(pendingDelete.id) }}
        isLoading={deleteMut.isPending}
        variant="destructive"
      />
    </>
  )
}
