"use client"

import { useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import {
  adminGetAuditLogFacets,
  adminListAuditLog,
  type AdminAuditLogRow,
} from "@/lib/actions/admin/audit-log"
import { adminGetFacilityOptions } from "@/lib/actions/admin/facilities"
import {
  AUDIT_FACILITY_FILTER_HINT,
  auditMetadataSections,
  normalizeAuditEntityType,
} from "@/lib/admin/audit-log-query"
import { clientErrorMessage } from "@/lib/action-result"
import { queryKeys } from "@/lib/query-keys"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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

const ALL = "__all__"

const WHEN_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

interface AuditFilters {
  action: string
  entityType: string
  actor: string
  facilityId: string
  from: string
  to: string
}

const EMPTY_FILTERS: AuditFilters = {
  action: "",
  entityType: "",
  actor: "",
  facilityId: "",
  from: "",
  to: "",
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-64 overflow-auto rounded bg-muted p-2 text-xs">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  )
}

function AuditDetails({ row }: { row: AdminAuditLogRow }) {
  const { before, after, rest } = auditMetadataSections(row.metadata)
  if (before === undefined && after === undefined && rest === null) {
    return <span className="text-muted-foreground">—</span>
  }
  return (
    <details>
      <summary className="cursor-pointer text-sm text-primary">Details</summary>
      <div className="mt-2 space-y-2">
        {before !== undefined && <JsonBlock label="Before" value={before} />}
        {after !== undefined && <JsonBlock label="After" value={after} />}
        {rest !== null && <JsonBlock label="Metadata" value={rest} />}
      </div>
    </details>
  )
}

export function AuditLogClient() {
  const [draft, setDraft] = useState<AuditFilters>(EMPTY_FILTERS)
  const [applied, setApplied] = useState<AuditFilters>(EMPTY_FILTERS)

  const { data: facets } = useQuery({
    queryKey: queryKeys.admin.auditLogFacets(),
    queryFn: () => adminGetAuditLogFacets(),
  })
  const { data: facilities = [] } = useQuery({
    queryKey: queryKeys.admin.facilityOptions(),
    queryFn: () => adminGetFacilityOptions(),
  })

  const query = useInfiniteQuery({
    queryKey: queryKeys.admin.auditLog({ ...applied }),
    queryFn: async ({ pageParam }) => {
      const res = await adminListAuditLog({ ...applied, cursor: pageParam })
      if (!res.ok) throw new Error(res.error)
      return res.data
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  })

  const rows = query.data?.pages.flatMap((p) => p.rows) ?? []
  const set = (key: keyof AuditFilters) => (value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }))

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault()
              setApplied(draft)
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="audit-action">Action</Label>
              <Input
                id="audit-action"
                value={draft.action}
                onChange={(e) => set("action")(e.target.value)}
                placeholder="e.g. contract.updated"
                maxLength={200}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-entity-type">Entity type</Label>
              <Select
                value={draft.entityType || ALL}
                onValueChange={(v) => set("entityType")(v === ALL ? "" : v)}
              >
                <SelectTrigger id="audit-entity-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All entity types</SelectItem>
                  {(facets?.entityTypes ?? []).map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-actor">Actor</Label>
              <Input
                id="audit-actor"
                value={draft.actor}
                onChange={(e) => set("actor")(e.target.value)}
                placeholder="Name or email"
                maxLength={200}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-facility">Entries recording this facility</Label>
              <Select
                value={draft.facilityId || ALL}
                onValueChange={(v) => set("facilityId")(v === ALL ? "" : v)}
              >
                <SelectTrigger id="audit-facility" aria-describedby="audit-facility-hint">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All facilities</SelectItem>
                  {facilities.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p id="audit-facility-hint" className="text-xs text-muted-foreground">
                {AUDIT_FACILITY_FILTER_HINT}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-from">From</Label>
              <Input
                id="audit-from"
                type="date"
                value={draft.from}
                onChange={(e) => set("from")(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-to">To</Label>
              <Input
                id="audit-to"
                type="date"
                value={draft.to}
                onChange={(e) => set("to")(e.target.value)}
              />
            </div>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit">Apply filters</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDraft(EMPTY_FILTERS)
                  setApplied(EMPTY_FILTERS)
                }}
              >
                Reset
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {query.isError ? (
            <p className="text-sm text-destructive">
              {clientErrorMessage(query.error, "Could not load the audit log")}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Entity</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.isLoading ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground">
                      Loading...
                    </TableCell>
                  </TableRow>
                ) : rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground">
                      No audit entries match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((r) => (
                    <TableRow key={r.id} className="align-top">
                      <TableCell className="whitespace-nowrap text-sm">
                        {WHEN_FORMAT.format(new Date(r.createdAt))}
                      </TableCell>
                      <TableCell className="tabular-nums text-sm">{r.action}</TableCell>
                      <TableCell className="text-sm">
                        <span className="block">{normalizeAuditEntityType(r.entityType)}</span>
                        {r.entityId && (
                          <span className="block tabular-nums text-xs text-muted-foreground">
                            {r.entityId}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        <span className="block">{r.actor.name}</span>
                        <span className="block text-xs text-muted-foreground">{r.actor.email}</span>
                      </TableCell>
                      <TableCell className="max-w-md">
                        <AuditDetails row={r} />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
          {query.hasNextPage && (
            <div className="mt-4 flex justify-center">
              <Button
                variant="outline"
                disabled={query.isFetchingNextPage}
                onClick={() => query.fetchNextPage()}
              >
                {query.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Load more
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
