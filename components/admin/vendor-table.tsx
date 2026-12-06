"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { Building2, CheckCircle, Users, FileText, Plus, Search } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { DataTable } from "@/components/shared/tables/data-table"
import { TenantDeleteDialog } from "./tenant-delete-dialog"
import { VendorDivisionsDialog } from "./vendor-divisions-dialog"
import { AICreditTierDialog } from "./ai-credit-tier-dialog"
import { FormDialog } from "@/components/shared/forms/form-dialog"
import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { getAdminVendorColumns } from "./vendor-columns"
import {
  describeAdminTablePage,
  describeAdminTableControlScope,
} from "./admin-table-page-summary"
import {
  adminGetVendors,
  adminRematchVendorCog,
  adminCreateVendor,
  adminUpdateVendor,
  adminDeleteVendor,
  type AdminVendorRow,
} from "@/lib/actions/admin/vendors"
import type {
  AdminCreateVendorInput,
  AdminDeleteTenantInput,
  AdminUpdateVendorInput,
} from "@/lib/validators/admin"
import type { SafeResult } from "@/lib/actions/safe-result"
import { queryKeys } from "@/lib/query-keys"
import {
  EMPTY_VENDOR_FORM,
  vendorCreatePayload,
  vendorEditForm,
  vendorStatusOptions,
  vendorUpdatePayload,
  type VendorForm,
} from "./vendor-edit-form"

function unwrapResult<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

type VendorTier = NonNullable<AdminCreateVendorInput["tier"]>

const vendorTiers: { value: VendorTier; label: string }[] = [
  { value: "standard", label: "Standard" },
  { value: "premium", label: "Premium" },
]

const VENDOR_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  inactive: "Inactive",
}

function vendorStatusLabel(status: string): string {
  return VENDOR_STATUS_LABELS[status] ?? `${status} (legacy)`
}

const VENDOR_NOUN = ["vendor", "vendors"] as const
const SEARCH_DEBOUNCE_MS = 250

interface VendorTableProps {
  initialCreateOpen?: boolean
}

export function VendorTable({ initialCreateOpen = false }: VendorTableProps = {}) {
  const qc = useQueryClient()
  const router = useRouter()
  const [formOpen, setFormOpen] = useState(initialCreateOpen)
  const [editing, setEditing] = useState<{ row: AdminVendorRow; initial: VendorForm } | null>(null)
  const [deleting, setDeleting] = useState<AdminVendorRow | null>(null)
  const [creditTarget, setCreditTarget] = useState<AdminVendorRow | null>(null)
  const [divisionsTarget, setDivisionsTarget] = useState<AdminVendorRow | null>(null)
  const [formData, setFormData] = useState<VendorForm>(EMPTY_VENDOR_FORM)

  const [page, setPage] = useState(1)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchTerm, setSearchTerm] = useState("")
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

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

  const filters = { page, search: searchTerm }
  const { data, isLoading, isFetching } = useQuery({
    queryKey: queryKeys.admin.vendors(filters),
    queryFn: () => adminGetVendors(filters),
    placeholderData: keepPreviousData,
  })

  const onMutationError = (verb: string) => (err: unknown) =>
    toast.error(clientErrorMessage(err, `Failed to ${verb} vendor`), {
      duration: verb === "delete" ? 12_000 : undefined,
    })

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: queryKeys.admin.vendorsBase })

  const createMut = useMutation({
    mutationFn: async (input: AdminCreateVendorInput) =>
      unwrapResult(await adminCreateVendor(input)),
    onSuccess: () => { invalidate(); setFormOpen(false); toast.success("Vendor created") },
    onError: onMutationError("create"),
  })

  const updateMut = useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AdminUpdateVendorInput }) =>
      unwrapResult(await adminUpdateVendor(id, input)),
    onSuccess: () => { invalidate(); setEditing(null); toast.success("Vendor updated") },
    onError: onMutationError("update"),
  })

  const deleteMut = useMutation({
    mutationFn: async (input: AdminDeleteTenantInput) =>
      unwrapResult(await adminDeleteVendor(input)),
    onSuccess: () => { invalidate(); setDeleting(null); toast.success("Vendor deleted") },
    onError: onMutationError("delete"),
  })

  const rematchMut = useMutation({
    mutationFn: async (vendor: AdminVendorRow) =>
      unwrapResult(await adminRematchVendorCog(vendor.id)),
    onSuccess: (result, vendor) => {
      toast.success(
        `Re-matched ${result.total.toLocaleString()} COG rows for ${vendor.name}: ${result.updated.toLocaleString()} updated, ${result.staleBefore.toLocaleString()} had pointed at deleted contracts`,
        { duration: 10_000 },
      )
    },
    onError: onMutationError("re-match COG for"),
  })

  const columns = getAdminVendorColumns(
    (v) => { const initial = vendorEditForm(v); setEditing({ row: v, initial }); setFormData(initial) },
    (v) => setDeleting(v),
    (v) => router.push(`/admin/users?vendorId=${encodeURIComponent(v.id)}`),
    (v) => {
      if (rematchMut.isPending) return
      toast.info(`Re-matching vendor COG for ${v.name}…`)
      rematchMut.mutate(v)
    },
    (v) => setCreditTarget(v),
    (v) => setDivisionsTarget(v),
  )

  const handleSubmit = async () => {
    try {
      if (editing) {
        const input = vendorUpdatePayload(editing.initial, formData)
        if (Object.keys(input).length === 0) {
          setEditing(null)
          toast.info("No changes to save")
          return
        }
        await updateMut.mutateAsync({ id: editing.row.id, input })
      } else {
        await createMut.mutateAsync(vendorCreatePayload(formData))
      }
    } catch {}
  }

  const vendors = data?.vendors ?? []
  const currentPage = data?.page ?? 1
  const pageCount = data?.pageCount ?? 1

  const stat = (value: number | undefined) => value ?? "—"

  const summary = data
    ? describeAdminTablePage({
        rowCount: vendors.length,
        page: currentPage,
        pageSize: data.pageSize,
        total: data.total,
        catalogTotal: data.catalogTotal,
        search: data.search,
        noun: VENDOR_NOUN,
      })
    : null
  const controlScope = data
    ? describeAdminTableControlScope({
        rowCount: vendors.length,
        pageCount,
        catalogTotal: data.catalogTotal,
        noun: VENDOR_NOUN,
      })
    : null

  return (
    <>
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                <Building2 className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(data?.catalogTotal)}</p>
                <p className="text-xs text-muted-foreground">Total Vendors</p>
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
                <p className="text-2xl font-bold">{stat(data?.onboardedTotal)}</p>
                <p className="text-xs text-muted-foreground">Onboarded</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Users className="h-5 w-5 text-blue-700 dark:text-blue-400" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(data?.userTotal)}</p>
                <p className="text-xs text-muted-foreground">Vendor Users</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100">
                <FileText className="h-5 w-5 text-purple-700" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stat(data?.contractTotal)}</p>
                <p className="text-xs text-muted-foreground">Contracts (all statuses)</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <DataTable
        columns={columns}
        data={vendors}
        isLoading={isLoading}
        pagination={false}
        enableColumnFilters
        filterComponent={
          <>
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder="Search all vendors..."
                aria-label="Search all vendors"
                value={searchQuery}
                onChange={(e) => handleSearchQueryChange(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button size="sm" className="gap-2" onClick={() => { setFormData(EMPTY_VENDOR_FORM); setFormOpen(true) }}>
              <Plus className="size-4" /> Add Vendor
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
      <FormDialog
        open={formOpen || !!editing}
        onOpenChange={(open) => { if (!open) { setFormOpen(false); setEditing(null) } }}
        title={editing ? "Edit Vendor" : "Add New Vendor"}
        description={editing ? "Modify vendor details" : "Add a new vendor organization to the platform"}
        onSubmit={handleSubmit}
        isSubmitting={createMut.isPending || updateMut.isPending}
      >
        <Field label="Vendor Name" required>
          <Input value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} placeholder="Enter vendor name" />
        </Field>
        <Field label="Code">
          <Input value={formData.code} onChange={(e) => setFormData({ ...formData, code: e.target.value })} placeholder="e.g., STR" />
        </Field>
        <Field label="Contact Name">
          <Input value={formData.contactName} onChange={(e) => setFormData({ ...formData, contactName: e.target.value })} placeholder="Primary contact name" />
        </Field>
        <Field label="Contact Email">
          <Input value={formData.contactEmail} onChange={(e) => setFormData({ ...formData, contactEmail: e.target.value })} placeholder="admin@vendor.com" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Tier">
            <Select value={formData.tier} onValueChange={(v) => setFormData({ ...formData, tier: v })}>
              <SelectTrigger aria-label="Tier"><SelectValue /></SelectTrigger>
              <SelectContent>
                {vendorTiers.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Status">
            <Select value={formData.status} onValueChange={(v) => setFormData({ ...formData, status: v })}>
              <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {vendorStatusOptions(editing?.initial.status ?? formData.status).map((status) => (
                  <SelectItem key={status} value={status}>
                    {vendorStatusLabel(status)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      </FormDialog>
      <AICreditTierDialog
        entityType="vendor"
        target={creditTarget}
        onOpenChange={(open) => { if (!open) setCreditTarget(null) }}
      />
      <VendorDivisionsDialog
        vendor={divisionsTarget}
        onOpenChange={(open) => { if (!open) setDivisionsTarget(null) }}
      />
      <TenantDeleteDialog
        noun="vendor"
        target={deleting}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        onConfirm={async (input) => { try { await deleteMut.mutateAsync(input) } catch {} }}
        isLoading={deleteMut.isPending}
      />
    </>
  )
}
