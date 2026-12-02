import { headers } from "next/headers"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { getActiveSession } from "@/lib/auth/active-session"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"

export interface AiDocumentListItem {
  id: string
  name: string
  type: string
  uploadDate: string
  indexStatus: string
  indexedAt: string | null
  pageCount: number
  contractId: string
  contractName: string
  vendorName: string
}

export async function GET() {
  const session = await getActiveSession(await headers())
  if (!session) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: { organization: { include: { facility: true } } },
  })
  const facility = member?.organization?.facility
  if (!facility) {
    return Response.json({ error: "No active facility" }, { status: 403 })
  }

  const docs = await prisma.contractDocument.findMany({
    where: { contract: contractsOwnedByFacility(facility.id) },
    orderBy: { uploadDate: "desc" },
    include: {
      contract: {
        select: {
          id: true,
          name: true,
          vendor: { select: { name: true } },
        },
      },
      _count: { select: { pages: true } },
    },
  })

  const items: AiDocumentListItem[] = docs.map((d) => ({
    id: d.id,
    name: d.name,
    type: String(d.type),
    uploadDate: d.uploadDate.toISOString(),
    indexStatus: d.indexStatus,
    indexedAt: d.indexedAt ? d.indexedAt.toISOString() : null,
    pageCount: d._count.pages,
    contractId: d.contract.id,
    contractName: d.contract.name,
    vendorName: d.contract.vendor.name,
  }))

  return Response.json(serialize({ documents: items }))
}
