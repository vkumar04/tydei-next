import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { requireFacility } from "@/lib/actions/auth"
import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { PageHeader } from "@/components/shared/page-header"
import { InvoiceValidationDetail } from "@/components/facility/invoices/invoice-validation-detail"
import { openInvoiceFindings } from "@/lib/invoices/findings"
import {
  computeInvoiceValidation,
  InvoiceNotFoundError,
} from "@/lib/invoices/validation-store"

interface Props {
  params: Promise<{ id: string }>
}

type DisputeStatus = "none" | "disputed" | "resolved" | "rejected"

export default async function InvoiceDetailPage({ params }: Props) {
  const { facility } = await requireFacility()
  const { id } = await params
  const invoice = await prisma.invoice.findFirst({
    where: { id, facilityId: facility.id },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      invoiceDate: true,
      disputeStatus: true,
      disputeNote: true,
      disputeResolutionNote: true,
      totalInvoiceCost: true,
      validatedAt: true,
      validationFlags: true,
      lineItems: { select: { validationFlags: true } },
      vendor: { select: { name: true } },
    },
  })
  if (!invoice) notFound()

  const validation = await computeInvoiceValidation(id, facility.id).catch((err: unknown) => {
    if (err instanceof InvoiceNotFoundError) notFound()
    throw err
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Invoice ${invoice.invoiceNumber}`}
        description={`${invoice.vendor.name} - Validation results`}
        action={
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard/invoice-validation">
              <ArrowLeft className="mr-2 h-4 w-4" />
              All invoices
            </Link>
          </Button>
        }
      />
      <InvoiceValidationDetail
        validation={serialize(validation)}
        invoice={{
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          vendorName: invoice.vendor.name,
          status: invoice.status,
          invoiceDate: invoice.invoiceDate.toISOString(),
          disputeStatus: invoice.disputeStatus as DisputeStatus,
          disputeNote: invoice.disputeNote ?? null,
          disputeResolutionNote: invoice.disputeResolutionNote ?? null,
          totalInvoiceCost: Number(invoice.totalInvoiceCost ?? 0),
          validatedAt: invoice.validatedAt ? invoice.validatedAt.toISOString() : null,
          openFindings: openInvoiceFindings(invoice),
        }}
      />
    </div>
  )
}
