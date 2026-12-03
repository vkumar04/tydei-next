import { notFound } from "next/navigation"
import Link from "next/link"
import { getBundle } from "@/lib/actions/bundles"
import { Button } from "@/components/ui/button"
import { EditBundleForm } from "./edit-bundle-form"
import { requireFacility } from "@/lib/actions/auth"
import { redirectUnlessCanMutate } from "@/lib/auth/page-gates"
import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"

export default async function EditBundlePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { facility } = await requireFacility()
  const { id } = await params
  await redirectUnlessCanMutate(`/dashboard/contracts/bundles/${id}`)
  const data = await getBundle(id)
  if (!data) notFound()
  const { bundle } = data
  const memberContractIds = bundle.members
    .map((m) => m.contractId)
    .filter((cid): cid is string => cid !== null)
  const [contracts, vendors] = await Promise.all([
    prisma.contract.findMany({
      where: {
        AND: [
          contractsOwnedByFacility(facility.id),
          { OR: [inForceContractWhere(), { id: { in: memberContractIds } }] },
        ],
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.vendor.findMany({
      where: { status: "active" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            Edit bundle
          </p>
          <h1 className="text-2xl font-semibold">
            {bundle.primaryContract.name}
          </h1>
        </div>
        <Button variant="outline" asChild>
          <Link href={`/dashboard/contracts/bundles/${id}`}>← Cancel</Link>
        </Button>
      </div>

      <EditBundleForm
        bundleId={bundle.id}
        contracts={contracts}
        vendors={vendors}
        initial={{
          complianceMode: bundle.complianceMode as
            | "all_or_nothing"
            | "proportional"
            | "cross_vendor",
          baseRate: bundle.baseRate == null ? null : Number(bundle.baseRate),
          bonusRate: bundle.bonusRate == null ? null : Number(bundle.bonusRate),
          acceleratorMultiplier:
            bundle.acceleratorMultiplier == null
              ? null
              : Number(bundle.acceleratorMultiplier),
          facilityBonusRate:
            bundle.facilityBonusRate == null
              ? null
              : Number(bundle.facilityBonusRate),
          effectiveStart: bundle.effectiveStart
            ? String(bundle.effectiveStart)
            : null,
          effectiveEnd: bundle.effectiveEnd
            ? String(bundle.effectiveEnd)
            : null,
          members: bundle.members.map((m) => ({
            contractId: m.contractId,
            vendorId: m.vendorId,
            minimumSpend: m.minimumSpend == null ? null : Number(m.minimumSpend),
            weightPercent: Number(m.weightPercent),
            rebateContribution:
              m.rebateContribution == null ? null : Number(m.rebateContribution),
          })),
        }}
      />
    </div>
  )
}
