import { requireVendor } from "@/lib/actions/auth"
import { prisma } from "@/lib/db"
import { vendorRelatedFacilityWhere } from "@/lib/vendors/related-facilities"
import { VendorContractSubmission } from "@/components/vendor/contracts/vendor-contract-submission"
import { Button } from "@/components/ui/button"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { redirectUnlessCanMutate } from "@/lib/auth/page-gates"

export default async function NewVendorContractPage() {
  const { vendor } = await requireVendor()
  await redirectUnlessCanMutate("/vendor/contracts")

  const facilities = await prisma.facility.findMany({
    where: { status: "active", ...vendorRelatedFacilityWhere(vendor.id) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/vendor/contracts">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Submit New Contract</h1>
          <p className="text-muted-foreground">
            Submit a contract for facility review and approval
          </p>
        </div>
      </div>
      <VendorContractSubmission
        vendorId={vendor.id}
        vendorName={vendor.name}
        facilities={facilities}
      />
    </div>
  )
}
