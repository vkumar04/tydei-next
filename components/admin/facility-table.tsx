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
import { Input } from "@/components/ui/input"
import { DataTable } from "@/components/shared/tables/data-table"
import { TenantDeleteDialog } from "./tenant-delete-dialog"
import { getFacilityColumns } from "./facility-columns"
import { FacilityFormDialog } from "./facility-form-dialog"
import { AICreditTierDialog } from "./ai-credit-tier-dialog"
import {
  describeAdminTablePage,
  describeAdminTableControlScope,
} from "./admin-table-page-summary"
import {
  adminGetFacilities,
  adminCreateFacility,
  adminUpdateFacility,
  adminDeleteFacility,
  type AdminFacilityRow,
} from "@/lib/actions/admin/facilities"
import type { AdminCreateFacilityInput, AdminDeleteTenantInput } from "@/lib/validators/admin"
import type { SafeResult } from "@/lib/actions/safe-result"
import { queryKeys } from "@/lib/query-keys"

function unwrapResult<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

const FACILITY_NOUN = ["facility", "facilities"] as const
const SEARCH_DEBOUNCE_MS = 250

interface FacilityTableProps {
  initialCreateOpen?: boolean
}

export function FacilityTable({ initialCreateOpen = false }: FacilityTableProps = {}) {
  const qc = useQueryClient()
  const router = useRouter()
  const [formOpen, setFormOpen] = useState(initialCreateOpen)
  const [editing, setEditing] = useState<AdminFacilityRow | null>(null)
  const [deleting, setDeleting] = useState<AdminFacilityRow | null>(null)
  const [creditTarget, setCreditTarget] = useState<AdminFacilityRow | null>(null)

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
    queryKey: queryKeys.admin.facilities(filters),
    queryFn: () => adminGetFacilities(filters),
    placeholderData: keepPreviousData,
  })

  const onMutationError = (verb: string) => (err: unknown) =>
    toast.error(clientErrorMessage(err, `Failed to ${verb} facility`), {
      duration: verb === "delete" ? 12_000 : undefined,
    })

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: queryKeys.admin.facilitiesBase })

  const createMut = useMutation({
    mutationFn: async (input: AdminCreateFacilityInput) =>
      unwrapResult(await adminCreateFacility(input)),
    onSuccess: () => { invalidate(); setFormOpen(false); toast.success("Facility created") },
    onError: onMutationError("create"),
  })

  const updateMut = useMutation({
    mutationFn: async ({ id, input }: { id: string; input: AdminCreateFacilityInput }) =>
      unwrapResult(await adminUpdateFacility(id, input)),
    onSuccess: () => { invalidate(); setEditing(null); toast.success("Facility updated") },
    onError: onMutationError("update"),
  })

  const deleteMut = useMutation({
    mutationFn: async (input: AdminDeleteTenantInput) =>
      unwrapResult(await adminDeleteFacility(input)),
    onSuccess: () => { invalidate(); setDeleting(null); toast.success("Facility deleted") },
    onError: onMutationError("delete"),
  })

  const columns = getFacilityColumns(
    (f) => setEditing(f),
    (f) => setDeleting(f),
    (f) => router.push(`/admin/users?facilityId=${encodeURIComponent(f.id)}`),
    (f) => setCreditTarget(f),
  )

  const facilities = data?.facilities ?? []
  const currentPage = data?.page ?? 1
  const pageCount = data?.pageCount ?? 1

  const stat = (value: number | undefined) => value ?? "—"

  const summary = data
    ? describeAdminTablePage({
        rowCount: facilities.length,
        page: currentPage,
        pageSize: data.pageSize,
        total: data.total,
        catalogTotal: data.catalogTotal,
        search: data.search,
        noun: FACILITY_NOUN,
      })
    : null
  const controlScope = data
    ? describeAdminTableControlScope({
        rowCount: facilities.length,
        pageCount,
        catalogTotal: data.catalogTotal,
        noun: FACILITY_NOUN,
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
                <p className="text-xs text-muted-foreground">Total Facilities</p>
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
                <p className="text-2xl font-bold">{stat(data?.activeTotal)}</p>
                <p className="text-xs text-muted-foreground">Active</p>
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
                <p className="text-xs text-muted-foreground">Total Users</p>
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
                <p className="text-xs text-muted-foreground">Contracts owned by a facility (all statuses)</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <DataTable
        columns={columns}
        data={facilities}
        isLoading={isLoading}
        pagination={false}
        enableColumnFilters
        filterComponent={
          <>
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder="Search all facilities..."
                aria-label="Search all facilities"
                value={searchQuery}
                onChange={(e) => handleSearchQueryChange(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button size="sm" className="gap-2" onClick={() => setFormOpen(true)}>
              <Plus className="size-4" /> Add Facility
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
      <FacilityFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        onSubmit={async (d) => { try { await createMut.mutateAsync(d) } catch {} }}
        isSubmitting={createMut.isPending}
      />
      {editing && (
        <FacilityFormDialog
          facility={{ id: editing.id, name: editing.name, type: editing.type as AdminCreateFacilityInput["type"], status: editing.status as AdminCreateFacilityInput["status"], city: editing.city ?? undefined, state: editing.state ?? undefined }}
          open={!!editing}
          onOpenChange={() => setEditing(null)}
          onSubmit={async (d) => { try { await updateMut.mutateAsync({ id: editing.id, input: d }) } catch {} }}
          isSubmitting={updateMut.isPending}
        />
      )}
      <AICreditTierDialog
        entityType="facility"
        target={creditTarget}
        onOpenChange={(open) => { if (!open) setCreditTarget(null) }}
      />
      <TenantDeleteDialog
        noun="facility"
        target={deleting}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        onConfirm={async (input) => { try { await deleteMut.mutateAsync(input) } catch {} }}
        isLoading={deleteMut.isPending}
      />
    </>
  )
}
