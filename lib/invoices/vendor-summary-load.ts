import { prisma } from "@/lib/db"
import { invoiceDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import { VOID_STATUS } from "@/lib/invoices/status"
import {
  summarizeVendorInvoiceGroups,
  type VendorInvoiceSummary,
} from "@/lib/invoices/vendor-summary"

export async function loadVendorInvoiceSummary(
  vendorId: string,
  divisionIds: string[] | undefined,
): Promise<VendorInvoiceSummary> {
  const groups = await prisma.invoice.groupBy({
    by: ["status", "disputeStatus"],
    where: {
      AND: [
        { vendorId },
        invoiceDivisionVisibleWhere(vendorId, divisionIds),
        { status: { not: VOID_STATUS } },
      ],
    },
    _count: { _all: true },
    _sum: { totalInvoiceCost: true },
  })
  return summarizeVendorInvoiceGroups(
    groups.map((g) => ({
      status: g.status,
      disputeStatus: g.disputeStatus,
      count: g._count._all,
      amount: Number(g._sum.totalInvoiceCost ?? 0),
    })),
  )
}
