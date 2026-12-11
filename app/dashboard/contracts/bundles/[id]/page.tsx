import Link from "next/link"
import { notFound } from "next/navigation"
import { getBundle } from "@/lib/actions/bundles"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { BundleImpactAnalysisCard } from "@/components/contracts/bundle-impact-analysis-card"
import { BundleDeleteButton } from "@/components/contracts/bundle-delete-button"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { requireFacility } from "@/lib/actions/auth"
import { formatCalendarDate, formatCurrency, formatPercent } from "@/lib/formatting"
import {
  BUNDLE_BONUS_LEVEL_LABELS,
  BUNDLE_MODE_LABELS,
  bundleCountedThroughLabel,
  BUNDLE_STATUS_LABELS,
} from "@/lib/contracts/bundle-labels"

const fmt = formatCurrency

export default async function BundleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  await requireFacility()
  const { id } = await params
  const data = await getBundle(id)
  if (!data) notFound()
  const { bundle, status } = data

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            Tie-in bundle
          </p>
          <h1 className="text-2xl font-semibold">
            {bundle.primaryContract.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {bundle.primaryContract.vendor.name} ·{" "}
            {BUNDLE_MODE_LABELS[bundle.complianceMode]}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" asChild>
            <Link href="/dashboard/contracts/bundles">← Bundles</Link>
          </Button>
          <ReadOnlyGuard title="Read-only access can't edit bundles">
            <div className="flex items-center gap-2">
              <Button variant="outline" asChild>
                <Link href={`/dashboard/contracts/bundles/${bundle.id}/edit`}>
                  Edit
                </Link>
              </Button>
              <BundleDeleteButton
                bundleId={bundle.id}
                bundleLabel={bundle.primaryContract.name}
              />
            </div>
          </ReadOnlyGuard>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Compliance status</CardTitle>
          <CardDescription>
            {status
              ? `${BUNDLE_STATUS_LABELS[status.summary.complianceStatus]} · on-contract purchases at every participating facility${
                  status.windowStart || status.windowEnd
                    ? `, ${formatCalendarDate(status.windowStart)} to ${formatCalendarDate(status.windowEnd)}`
                    : ", all dates"
                }${bundleCountedThroughLabel(status.windowEnd)}.`
              : "Compliance could not be computed."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {status?.allOrNothing && (
            <>
              <Stat
                label="Total spend"
                value={fmt(status.allOrNothing.totalSpend)}
              />
              <Stat
                label="Rebate earned"
                value={fmt(status.allOrNothing.rebateEarned)}
              />
              <Stat
                label="Applicable rate"
                value={formatPercent(status.allOrNothing.applicableRate, 2)}
              />
              <Stat
                label="Bonus level"
                value={BUNDLE_BONUS_LEVEL_LABELS[status.allOrNothing.bonusLevel]}
              />
            </>
          )}
          {status?.proportional && (
            <>
              <Stat
                label="Overall compliance"
                value={`${(status.proportional.overallCompliance * 100).toFixed(1)}%`}
              />
              <Stat
                label="Effective rate"
                value={formatPercent(status.proportional.effectiveRate, 2)}
              />
              <Stat
                label="Rebate earned"
                value={fmt(status.proportional.rebateEarned)}
              />
              <Stat
                label="Lost rebate"
                value={fmt(status.proportional.lostRebate)}
              />
            </>
          )}
          {status?.crossVendor && (
            <>
              <Stat
                label="Total spend"
                value={fmt(status.crossVendor.totalSpend)}
              />
              <Stat
                label="Vendor rebates"
                value={fmt(status.crossVendor.vendorRebateTotal)}
              />
              <Stat
                label="Facility bonus"
                value={fmt(status.crossVendor.facilityBonus)}
              />
              <Stat
                label="Total rebate"
                value={fmt(status.crossVendor.totalRebate)}
              />
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            {bundle.members.length} member
            {bundle.members.length === 1 ? "" : "s"} tied to this bundle.
            {status ? null : " Spend and compliance could not be calculated right now."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-medium">Name</th>
                  <th className="py-2 pr-3 text-left font-medium">Vendor</th>
                  <th className="py-2 pr-3 text-right font-medium">Min spend</th>
                  <th className="py-2 pr-3 text-right font-medium">Spend</th>
                  {bundle.complianceMode === "proportional" && (
                    <th className="py-2 pr-3 text-right font-medium">Weight</th>
                  )}
                  {bundle.complianceMode === "cross_vendor" && (
                    <th className="py-2 pr-3 text-right font-medium">Rebate %</th>
                  )}
                  <th className="py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {!status
                  ? bundle.members.map((m) => (
                      <tr key={m.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 font-medium">
                          {m.contract ? (
                            <Link
                              href={`/dashboard/contracts/${m.contract.id}`}
                              className="hover:underline"
                            >
                              {m.contract.name}
                            </Link>
                          ) : (
                            "Vendor member"
                          )}
                        </td>
                        <td className="py-2 pr-3 text-muted-foreground">
                          {m.contract?.vendor.name ?? "—"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {m.minimumSpend != null && Number(m.minimumSpend) > 0
                            ? fmt(Number(m.minimumSpend))
                            : "—"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">—</td>
                        {bundle.complianceMode === "proportional" && (
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {formatPercent(Number(m.weightPercent), 0)}
                          </td>
                        )}
                        {bundle.complianceMode === "cross_vendor" && (
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {m.rebateContribution != null
                              ? formatPercent(Number(m.rebateContribution), 2)
                              : "—"}
                          </td>
                        )}
                        <td className="py-2 text-right text-muted-foreground">—</td>
                      </tr>
                    ))
                  : null}
                {(status?.members ?? []).map((m) => (
                  <tr key={m.memberId} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">
                      {m.contractId ? (
                        <Link
                          href={`/dashboard/contracts/${m.contractId}`}
                          className="hover:underline"
                        >
                          {m.label}
                        </Link>
                      ) : (
                        m.label
                      )}
                      {m.countsAllPurchases ? (
                        <div className="text-xs font-normal text-muted-foreground">
                          No contract: all purchases at your facility count
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {m.vendorName ?? "—"}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {m.minimumSpend > 0 ? fmt(m.minimumSpend) : "—"}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {fmt(m.currentSpend)}
                    </td>
                    {bundle.complianceMode === "proportional" && (
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatPercent(m.weightPercent, 0)}
                      </td>
                    )}
                    {bundle.complianceMode === "cross_vendor" && (
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {m.rebateContribution != null
                          ? formatPercent(m.rebateContribution, 2)
                          : "—"}
                      </td>
                    )}
                    <td className="py-2 text-right">
                      {m.compliant ? (
                        <Badge variant="secondary">Met</Badge>
                      ) : (
                        <Badge variant="destructive">{fmt(m.shortfall)} short</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {status?.complianceMode === "all_or_nothing" &&
        status.summary.membersBelowMinimum > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Non-compliant members</CardTitle>
              <CardDescription>
                Bundle is non-compliant overall until every member meets
                their minimum.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1 text-sm">
                {status.members
                  .filter((m) => m.shortfall > 0)
                  .map((m) => (
                    <li key={m.memberId}>
                      <Badge variant="destructive" className="mr-2">
                        {fmt(m.shortfall)} short
                      </Badge>
                      {m.label}
                    </li>
                  ))}
              </ul>
            </CardContent>
          </Card>
        )}

      {bundle.complianceMode === "all_or_nothing" &&
        bundle.baseRate != null &&
        bundle.members.length > 0 && (
          <BundleImpactAnalysisCard
            members={
              status
                ? status.members.map((m) => ({
                    label: m.label,
                    minimumSpend: m.minimumSpend,
                  }))
                : bundle.members.map((m) => ({
                    label: m.contract?.name ?? "Vendor member",
                    minimumSpend: m.minimumSpend != null ? Number(m.minimumSpend) : 0,
                  }))
            }
            bundle={{
              baseRate: Number(bundle.baseRate),
              bonusRate:
                bundle.bonusRate != null
                  ? Number(bundle.bonusRate)
                  : undefined,
              acceleratorMultiplier:
                bundle.acceleratorMultiplier != null
                  ? Number(bundle.acceleratorMultiplier)
                  : bundle.bonusMultiplier != null
                    ? Number(bundle.bonusMultiplier)
                    : undefined,
            }}
          />
        )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  )
}
