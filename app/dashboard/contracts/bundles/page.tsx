import Link from "next/link"
import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { listBundles } from "@/lib/actions/bundles"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { NewBundleButton } from "@/components/contracts/new-bundle-button"
import { CrossVendorTieInsCard } from "@/components/facility/rebate-optimizer/cross-vendor-tie-ins-card"
import {
  BUNDLE_MODE_LABELS,
  showNoBundlesEmptyState,
} from "@/lib/contracts/bundle-labels"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { rebateOptimizerQueries } from "@/hooks/rebate-optimizer-queries"

export default async function BundlesPage() {
  const { facility } = await requireFacility()
  const queryClient = getQueryClient()
  const crossVendorQuery = rebateOptimizerQueries.crossVendorTieIns(facility.id)
  const [bundles] = await Promise.all([
    listBundles(),
    queryClient.prefetchQuery(crossVendorQuery),
  ])
  const crossVendorCount = queryClient.getQueryData(crossVendorQuery.queryKey)?.length ?? 0
  const showEmptyState = showNoBundlesEmptyState(bundles.length, crossVendorCount)

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Tie-In Bundles</h1>
          <p className="text-sm text-muted-foreground">
            Contracts grouped under one compliance and rebate structure:
            all-or-nothing, proportional, or cross-vendor.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" asChild>
            <Link href="/dashboard/contracts">← Contracts</Link>
          </Button>
          <NewBundleButton />
        </div>
      </div>

      {showEmptyState && (
        <Card>
          <CardHeader>
            <CardTitle>No bundles yet</CardTitle>
            <CardDescription>
              A bundle ties several contracts together so their minimums and
              rebates are evaluated as one.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {bundles.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {bundles.map((b) => (
            <Link
              key={b.id}
              href={`/dashboard/contracts/bundles/${b.id}`}
              className="block"
            >
              <Card className="transition-colors hover:border-primary">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="truncate text-base">
                      {b.primaryContract.name}
                    </CardTitle>
                    <Badge variant="outline" className="shrink-0 text-xs">
                      {BUNDLE_MODE_LABELS[b.complianceMode]}
                    </Badge>
                  </div>
                  <CardDescription className="truncate">
                    {b.primaryContract.vendor.name}
                  </CardDescription>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  {b._count.members} member
                  {b._count.members === 1 ? "" : "s"}
                  {b.baseRate != null && (
                    <> · base {Number(b.baseRate).toFixed(1)}%</>
                  )}
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <HydrationBoundary state={dehydrate(queryClient)}>
        <CrossVendorTieInsCard facilityId={facility.id} />
      </HydrationBoundary>
    </div>
  )
}
