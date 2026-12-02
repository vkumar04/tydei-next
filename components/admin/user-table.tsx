"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { Plus, Users, CheckCircle, Building2, Truck, Loader2, Search, X } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DataTable } from "@/components/shared/tables/data-table"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { FormDialog } from "@/components/shared/forms/form-dialog"
import { Stepper } from "@/components/shared/forms/stepper"
import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { ScrollArea } from "@/components/ui/scroll-area"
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
import { getUserColumns } from "./user-columns"
import {
  describeAdminTablePage,
  describeAdminTableControlScope,
} from "./admin-table-page-summary"
import {
  adminGetUsers,
  adminCreateUser,
  adminUpdateUser,
  adminDeleteUser,
  adminSetUserActive,
  type AdminUserRow,
} from "@/lib/actions/admin/users"
import { adminGetFacilityOptions } from "@/lib/actions/admin/facilities"
import { adminGetVendorOptions } from "@/lib/actions/admin/vendors"
import type { SafeResult } from "@/lib/actions/safe-result"
import type {
  AccessTierValue,
  AdminCreateUserInput,
  AdminUpdateUserInput,
  OrgRoleValue,
} from "@/lib/validators/admin-users"
import type { UserRole } from "@/lib/generated/prisma/client"
import { queryKeys } from "@/lib/query-keys"

const USER_NOUN = ["user", "users"] as const
const SEARCH_DEBOUNCE_MS = 250
const AUTO = "auto"

const TIER_LABELS: Record<AccessTierValue, string> = {
  super: "Super — full access, manages the team",
  advanced: "Advanced — can edit, can't manage settings",
  user: "User — read-only",
}

const ORG_ROLE_LABELS: Record<OrgRoleValue, string> = {
  owner: "Owner",
  admin: "Admin — can manage the team",
  member: "Member",
}

function unwrap<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

interface EditForm {
  name: string
  email: string
  role: UserRole
  tenantId: string
  accessTier: AccessTierValue | ""
  orgRole: OrgRoleValue | ""
  confirmRemoveMembership: boolean
}

function editFormFor(u: AdminUserRow): EditForm {
  const orgRole = u.orgRole?.split(":")[0]?.trim()
  return {
    name: u.name,
    email: u.email,
    role: u.role,
    tenantId: (u.role === "vendor" ? u.vendorId : u.facilityId) ?? "",
    accessTier: u.accessTier ?? "",
    orgRole:
      orgRole === "owner" || orgRole === "admin" || orgRole === "member" ? orgRole : "",
    confirmRemoveMembership: false,
  }
}

function buildUpdateInput(original: AdminUserRow, form: EditForm): AdminUpdateUserInput {
  const input: AdminUpdateUserInput = {}
  if (form.name.trim() !== original.name) input.name = form.name.trim()
  if (form.email.trim().toLowerCase() !== original.email) input.email = form.email.trim()
  const roleChanged = form.role !== original.role
  if (roleChanged) input.role = form.role
  if (form.role === "admin") {
    if (roleChanged && original.organizationName) {
      input.confirmRemoveMembership = form.confirmRemoveMembership
    }
    return input
  }
  const originalTenant = (original.role === "vendor" ? original.vendorId : original.facilityId) ?? ""
  const tenantChanged = roleChanged || form.tenantId !== originalTenant
  if (tenantChanged && form.tenantId) {
    if (form.role === "facility") input.facilityId = form.tenantId
    else input.vendorId = form.tenantId
  }
  const originalOrgRole = editFormFor(original).orgRole
  if (form.accessTier && (tenantChanged || form.accessTier !== original.accessTier)) {
    input.accessTier = form.accessTier
  }
  if (form.orgRole && (tenantChanged || form.orgRole !== originalOrgRole)) {
    input.orgRole = form.orgRole
  }
  return input
}

interface UserTableProps {
  facilityId?: string
  vendorId?: string
}

export function UserTable({ facilityId, vendorId }: UserTableProps = {}) {
  const qc = useQueryClient()
  const router = useRouter()
  const [roleFilter, setRoleFilter] = useState<string>("all")
  const [page, setPage] = useState(1)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchTerm, setSearchTerm] = useState("")
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [editing, setEditing] = useState<AdminUserRow | null>(null)
  const [deleting, setDeleting] = useState<AdminUserRow | null>(null)
  const [editForm, setEditForm] = useState<EditForm | null>(null)

  const [addOpen, setAddOpen] = useState(false)
  const [addStep, setAddStep] = useState(1)
  const [accessSearch, setAccessSearch] = useState("")
  const [assignableOnly, setAssignableOnly] = useState(true)
  const [addFormData, setAddFormData] = useState<Record<string, string>>({})
  const [selectedTenant, setSelectedTenant] = useState("")
  const [addTier, setAddTier] = useState<AccessTierValue | typeof AUTO>(AUTO)

  const handleSearchQueryChange = useCallback((next: string) => {
    setSearchQuery(next)
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    searchDebounceRef.current = setTimeout(() => {
      setSearchTerm(next.trim())
      setPage(1)
    }, SEARCH_DEBOUNCE_MS)
  }, [])

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    }
  }, [])

  const roleParam: UserRole | undefined =
    roleFilter === "all"
      ? undefined
      : roleFilter === "operator"
        ? "admin"
        : (roleFilter as UserRole)
  const filters = {
    page,
    search: searchTerm,
    ...(roleParam ? { role: roleParam } : {}),
    ...(facilityId ? { facilityId } : {}),
    ...(vendorId ? { vendorId } : {}),
  }

  const { data, isLoading, isFetching, error: listError } = useQuery({
    queryKey: queryKeys.admin.users(filters),
    queryFn: async () => unwrap(await adminGetUsers(filters)),
    placeholderData: keepPreviousData,
  })

  const optionsNeeded = addOpen || !!editing
  const { data: facilityOptionsData } = useQuery({
    queryKey: queryKeys.admin.facilityOptions(),
    queryFn: () => adminGetFacilityOptions(),
    enabled: optionsNeeded,
  })

  const { data: vendorOptionsData } = useQuery({
    queryKey: queryKeys.admin.vendorOptions(),
    queryFn: () => adminGetVendorOptions(),
    enabled: optionsNeeded,
  })

  const onMutationError = (verb: string) => (err: unknown) =>
    toast.error(err instanceof Error && err.message ? err.message : `Failed to ${verb} user`)

  const invalidate = () => qc.invalidateQueries({ queryKey: queryKeys.admin.usersBase })

  const createMut = useMutation({
    mutationFn: async (input: AdminCreateUserInput) => unwrap(await adminCreateUser(input)),
    onSuccess: () => { invalidate(); resetAddForm(); toast.success("User created — invite sent") },
    onError: onMutationError("create"),
  })

  const updateMut = useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AdminUpdateUserInput }) =>
      unwrap(await adminUpdateUser(id, input)),
    onSuccess: () => { invalidate(); closeEdit(); toast.success("User updated") },
    onError: onMutationError("update"),
  })

  const toggleActiveMut = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) =>
      unwrap(await adminSetUserActive(id, active)),
    onSuccess: (_d, v) => {
      invalidate()
      toast.success(v.active ? "User reactivated" : "User deactivated — sessions ended")
    },
    onError: onMutationError("update"),
  })

  const deleteMut = useMutation({
    mutationFn: async (id: string) => unwrap(await adminDeleteUser(id)),
    onSuccess: () => { invalidate(); setDeleting(null); toast.success("User deleted") },
    onError: onMutationError("delete"),
  })

  const facilityOptions = facilityOptionsData ?? []
  const vendorOptions = vendorOptionsData ?? []

  const addRole = (addFormData.role ?? "facility") as UserRole
  const isVendorRole = addRole === "vendor"
  const needsAccessStep = addRole !== "admin"
  const accessOptions = isVendorRole ? vendorOptions : facilityOptions
  const visibleAccessOptions = accessOptions.filter((o) => {
    if (assignableOnly && !o.canHaveUsers) return false
    const q = accessSearch.trim().toLowerCase()
    return !q || o.name.toLowerCase().includes(q)
  })

  const step1Complete =
    (addFormData.name ?? "").trim().length >= 2 &&
    /.+@.+\..+/.test(addFormData.email ?? "")
  const canSubmit = step1Complete && (!needsAccessStep || selectedTenant !== "")

  const STEP_LABELS = ["Details", needsAccessStep ? "Access" : "Review"]

  const closeEdit = () => {
    setEditing(null)
    setEditForm(null)
  }

  const columns = getUserColumns(
    (u) => { setEditing(u); setEditForm(editFormFor(u)) },
    (u) => setDeleting(u),
    (u) => toggleActiveMut.mutate({ id: u.id, active: !!u.deactivatedAt }),
  )

  const editTenantOptions =
    editForm?.role === "vendor" ? vendorOptions : editForm?.role === "facility" ? facilityOptions : []
  const editRemovesMembership =
    !!editing && !!editForm && editForm.role === "admin" && editing.role !== "admin" && !!editing.organizationName
  const editNeedsTenant =
    !!editing && !!editForm && editForm.role !== "admin" && editForm.role !== editing.role && !editForm.tenantId
  const editBlocked =
    (editRemovesMembership && !editForm?.confirmRemoveMembership) || editNeedsTenant

  const handleEditSubmit = async () => {
    if (!editing || !editForm) return
    if (editNeedsTenant) {
      toast.error(`Choose the ${editForm.role} this user belongs to.`)
      return
    }
    if (editRemovesMembership && !editForm.confirmRemoveMembership) {
      toast.error("Confirm removing their organization membership first.")
      return
    }
    const input = buildUpdateInput(editing, editForm)
    if (Object.keys(input).length === 0) {
      closeEdit()
      return
    }
    try {
      await updateMut.mutateAsync({ id: editing.id, input })
    } catch {}
  }

  const handleAddSubmit = async () => {
    try {
      await createMut.mutateAsync({
        name: addFormData.name ?? "",
        email: addFormData.email ?? "",
        role: addRole,
        facilityId: addRole === "facility" ? selectedTenant : null,
        vendorId: addRole === "vendor" ? selectedTenant : null,
        accessTier: addRole !== "admin" && addTier !== AUTO ? addTier : null,
      })
    } catch {}
  }

  const resetAddForm = () => {
    setAddOpen(false)
    setAddStep(1)
    setAddFormData({})
    setSelectedTenant("")
    setAddTier(AUTO)
  }

  const users = data?.users ?? []
  const stats = data?.stats
  const currentPage = data?.page ?? 1
  const pageCount = data?.pageCount ?? 1
  const stat = (value: number | undefined) => value ?? "—"

  const summary = data
    ? describeAdminTablePage({
        rowCount: users.length,
        page: currentPage,
        pageSize: data.pageSize,
        total: data.total,
        catalogTotal: data.catalogTotal,
        search: data.search,
        noun: USER_NOUN,
      })
    : null
  const controlScope = data
    ? describeAdminTableControlScope({
        rowCount: users.length,
        pageCount,
        catalogTotal: data.catalogTotal,
        noun: USER_NOUN,
      })
    : null

  return (
    <>
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                <Users className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(stats?.total)}</p>
                <p className="text-xs text-muted-foreground">Total Users</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-900/30">
                <CheckCircle className="h-5 w-5 text-green-700 dark:text-green-400" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(stats?.active)}</p>
                <p className="text-xs text-muted-foreground">Active (not deactivated)</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Building2 className="h-5 w-5 text-blue-700 dark:text-blue-400" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(stats?.facility)}</p>
                <p className="text-xs text-muted-foreground">Facility Users</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100">
                <Truck className="h-5 w-5 text-purple-700" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(stats?.vendor)}</p>
                <p className="text-xs text-muted-foreground">Vendor Users</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {(facilityId || vendorId) && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Showing members of</span>
          <span className="inline-flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-sm">
            {facilityId ? <Building2 className="size-3.5" /> : <Truck className="size-3.5" />}
            {data?.tenantFilter?.name ?? (facilityId ? "this facility" : "this vendor")}
            <button
              type="button"
              className="ml-1 rounded-full p-0.5 hover:bg-background"
              aria-label="Clear organization filter"
              onClick={() => router.replace("/admin/users")}
            >
              <X className="size-3.5" />
            </button>
          </span>
        </div>
      )}
      {listError && (
        <p className="text-sm text-destructive">{listError.message}</p>
      )}

      <Tabs
        value={roleFilter}
        onValueChange={(v) => { setRoleFilter(v); setPage(1) }}
        className="mb-4"
      >
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="facility">Facility</TabsTrigger>
          <TabsTrigger value="vendor">Vendor</TabsTrigger>
          <TabsTrigger value="operator">Operator ({stat(stats?.admin)})</TabsTrigger>
        </TabsList>
      </Tabs>
      <DataTable
        columns={columns}
        data={users}
        isLoading={isLoading}
        pagination={false}
        enableColumnFilters
        filterComponent={
          <>
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder="Search all users by name or email..."
                aria-label="Search all users"
                value={searchQuery}
                onChange={(e) => handleSearchQueryChange(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button size="sm" className="gap-2" onClick={() => { resetAddForm(); setAddOpen(true) }}>
              <Plus className="size-4" /> Add User
            </Button>
          </>
        }
      />

      {summary && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <p className="text-sm text-muted-foreground">{summary}</p>
            {controlScope && (
              <p className="text-xs text-muted-foreground">{controlScope}</p>
            )}
          </div>
          {pageCount > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">
                Page {currentPage.toLocaleString()} of {pageCount.toLocaleString()}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.max(1, currentPage - 1))}
                disabled={currentPage <= 1 || isFetching}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.min(pageCount, currentPage + 1))}
                disabled={currentPage >= pageCount || isFetching}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={(open) => { if (!open) resetAddForm() }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Add New User</DialogTitle>
            <DialogDescription>
              {addStep === 1
                ? "Who are they, and what kind of account is this?"
                : needsAccessStep
                  ? `Choose the one ${isVendorRole ? "vendor" : "facility"} they belong to and their access tier.`
                  : "Review and send the invite."}
            </DialogDescription>
          </DialogHeader>

          <Stepper current={addStep} steps={STEP_LABELS} />

          <div className="flex-1 overflow-auto px-1">
            {addStep === 1 && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Full Name <span className="text-destructive">*</span></Label>
                    <Input
                      placeholder="Enter full name"
                      value={addFormData.name ?? ""}
                      onChange={(e) => setAddFormData({ ...addFormData, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Email <span className="text-destructive">*</span></Label>
                    <Input
                      type="email"
                      placeholder="user@example.com"
                      value={addFormData.email ?? ""}
                      onChange={(e) => setAddFormData({ ...addFormData, email: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Portal <span className="text-destructive">*</span></Label>
                  <Select
                    value={addFormData.role ?? "facility"}
                    onValueChange={(v) => {
                      setAddFormData({ ...addFormData, role: v })
                      setSelectedTenant("")
                    }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="facility">Facility</SelectItem>
                      <SelectItem value="vendor">Vendor</SelectItem>
                      <SelectItem value="admin">Platform admin</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <p className="rounded-lg border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
                  No password here — we email an invite and they choose their
                  own. The link is valid for 7 days.
                </p>
              </div>
            )}

            {addStep === 2 && needsAccessStep && (
              <div className="space-y-3">
                <Label>
                  {isVendorRole ? "Vendor" : "Facility"}{" "}
                  <span className="text-destructive">*</span>
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={accessSearch}
                    onChange={(e) => setAccessSearch(e.target.value)}
                    placeholder={`Search ${isVendorRole ? "vendors" : "facilities"}…`}
                    className="h-8 max-w-xs"
                    aria-label={`Search ${isVendorRole ? "vendors" : "facilities"}`}
                  />
                  <label
                    htmlFor="access-assignable-only"
                    className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
                  >
                    <Checkbox
                      id="access-assignable-only"
                      checked={assignableOnly}
                      onCheckedChange={(v) => setAssignableOnly(v === true)}
                    />
                    Only those that can have users
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">
                  Showing {visibleAccessOptions.length} of {accessOptions.length}
                  {" · "}
                  {accessOptions.filter((o) => o.canHaveUsers).length} can have
                  users
                </p>
                <ScrollArea className="h-56 rounded-md border p-3">
                  <div className="space-y-2" role="radiogroup" aria-label={isVendorRole ? "Vendor" : "Facility"}>
                    {visibleAccessOptions.length === 0 && (
                      <p className="p-2 text-sm text-muted-foreground">
                        No {isVendorRole ? "vendors" : "facilities"} match.
                      </p>
                    )}
                    {visibleAccessOptions.map((o) => {
                      const selectable = o.canHaveUsers
                      return (
                        <label
                          key={o.id}
                          className={
                            selectable
                              ? "flex cursor-pointer items-center gap-2 rounded p-1 hover:bg-muted"
                              : "flex items-center gap-2 rounded p-1 opacity-60"
                          }
                        >
                          <input
                            type="radio"
                            name="add-user-tenant"
                            className="size-4 accent-primary"
                            disabled={!selectable}
                            checked={selectedTenant === o.id}
                            onChange={() => setSelectedTenant(o.id)}
                          />
                          <span className="text-sm">{o.name}</span>
                          {!selectable && (
                            <span className="ml-auto text-xs text-muted-foreground">
                              no organization yet
                            </span>
                          )}
                        </label>
                      )
                    })}
                  </div>
                </ScrollArea>
                <div className="space-y-2">
                  <Label>Access tier</Label>
                  <Select
                    value={addTier}
                    onValueChange={(v) => setAddTier(v as AccessTierValue | typeof AUTO)}
                  >
                    <SelectTrigger aria-label="Access tier"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={AUTO}>
                        Automatic — Super if they&apos;re the first member, otherwise User
                      </SelectItem>
                      <SelectItem value="super">{TIER_LABELS.super}</SelectItem>
                      <SelectItem value="advanced">{TIER_LABELS.advanced}</SelectItem>
                      <SelectItem value="user">{TIER_LABELS.user}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    A user belongs to exactly one organization. The first member
                    of an organization also becomes its team admin.
                  </p>
                </div>
              </div>
            )}

            {addStep === 2 && !needsAccessStep && (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  Platform admins aren&apos;t scoped to a facility or vendor —
                  they see every tenant, so there is nothing to assign.
                </p>
                <div className="rounded-lg border border-border bg-muted/50 p-3">
                  <p><span className="text-muted-foreground">Name:</span> {addFormData.name}</p>
                  <p><span className="text-muted-foreground">Email:</span> {addFormData.email}</p>
                  <p><span className="text-muted-foreground">Portal:</span> Platform admin</p>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            {addStep === 1 ? (
              <Button variant="outline" onClick={resetAddForm}>Cancel</Button>
            ) : (
              <Button variant="outline" onClick={() => setAddStep(1)}>Back</Button>
            )}
            {addStep === 1 ? (
              <Button onClick={() => setAddStep(2)} disabled={!step1Complete}>
                Next
              </Button>
            ) : (
              <Button onClick={handleAddSubmit} disabled={createMut.isPending || !canSubmit}>
                {createMut.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
                Create user & send invite
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <FormDialog
        open={!!editing && !!editForm}
        onOpenChange={(open) => { if (!open) closeEdit() }}
        title="Edit User"
        description="Modify user details, portal, organization and access tier"
        onSubmit={handleEditSubmit}
        isSubmitting={updateMut.isPending}
      >
        {editing && editForm && (
          <>
            <Field label="Name" required>
              <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            </Field>
            <Field label="Email" required>
              <Input value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
            </Field>
            <Field label="Portal" required>
              <Select
                value={editForm.role}
                onValueChange={(v) => {
                  const role = v as UserRole
                  const fresh = editFormFor(editing)
                  setEditForm({
                    ...editForm,
                    role,
                    tenantId: role === editing.role ? fresh.tenantId : "",
                    accessTier: role === editing.role ? fresh.accessTier : "",
                    orgRole: role === editing.role ? fresh.orgRole : "",
                    confirmRemoveMembership: false,
                  })
                }}
              >
                <SelectTrigger aria-label="Portal"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Platform admin</SelectItem>
                  <SelectItem value="facility">Facility</SelectItem>
                  <SelectItem value="vendor">Vendor</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {editForm.role !== "admin" && (
              <>
                <Field label={editForm.role === "vendor" ? "Vendor" : "Facility"} required={editForm.role !== editing.role}>
                  <Select
                    value={editForm.tenantId}
                    onValueChange={(v) => setEditForm({ ...editForm, tenantId: v })}
                  >
                    <SelectTrigger aria-label={editForm.role === "vendor" ? "Vendor" : "Facility"}>
                      <SelectValue placeholder={`Choose a ${editForm.role}`} />
                    </SelectTrigger>
                    <SelectContent>
                      {editTenantOptions
                        .filter((o) => o.canHaveUsers)
                        .map((o) => (
                          <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Access tier">
                  <Select
                    value={editForm.accessTier}
                    onValueChange={(v) => setEditForm({ ...editForm, accessTier: v as AccessTierValue })}
                  >
                    <SelectTrigger aria-label="Access tier">
                      <SelectValue placeholder="Automatic" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="super">{TIER_LABELS.super}</SelectItem>
                      <SelectItem value="advanced">{TIER_LABELS.advanced}</SelectItem>
                      <SelectItem value="user">{TIER_LABELS.user}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Organization role">
                  <Select
                    value={editForm.orgRole}
                    onValueChange={(v) => setEditForm({ ...editForm, orgRole: v as OrgRoleValue })}
                  >
                    <SelectTrigger aria-label="Organization role">
                      <SelectValue placeholder="Automatic" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="owner">{ORG_ROLE_LABELS.owner}</SelectItem>
                      <SelectItem value="admin">{ORG_ROLE_LABELS.admin}</SelectItem>
                      <SelectItem value="member">{ORG_ROLE_LABELS.member}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {editForm.role !== editing.role && (
                  <p className="text-xs text-muted-foreground">
                    Switching portals replaces their current membership
                    {editing.organizationName ? ` in ${editing.organizationName}` : ""} and
                    signs them out.
                  </p>
                )}
              </>
            )}
            {editRemovesMembership && (
              <label className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <Checkbox
                  checked={editForm.confirmRemoveMembership}
                  onCheckedChange={(v) =>
                    setEditForm({ ...editForm, confirmRemoveMembership: v === true })
                  }
                  aria-label="Confirm removing organization membership"
                />
                <span>
                  Platform admins have no tenant membership. Saving removes their
                  membership in {editing.organizationName} and signs them out.
                </span>
              </label>
            )}
            {editBlocked && (
              <p className="text-xs text-destructive">
                {editNeedsTenant
                  ? `Choose the ${editForm.role} this user belongs to.`
                  : "Confirm the membership removal to save."}
              </p>
            )}
          </>
        )}
      </FormDialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={() => setDeleting(null)}
        title="Delete User"
        description={`Are you sure you want to delete "${deleting?.name}"? Users with history (audit entries, contracts, payments) can't be deleted — deactivate them instead.`}
        onConfirm={async () => { if (deleting) { try { await deleteMut.mutateAsync(deleting.id) } catch {} } }}
        isLoading={deleteMut.isPending}
        variant="destructive"
      />
    </>
  )
}
