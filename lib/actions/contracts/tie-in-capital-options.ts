"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { tieInCapitalTargetWhere } from "@/lib/contracts/tie-in-capital-link"

export interface TieInCapitalLinkOption {
  id: string
  name: string
  contractNumber: string | null
}

const inputSchema = z.object({
  vendorId: z.string().trim().min(1).max(64),
  contractId: z.string().trim().min(1).max(64).nullable(),
})

export async function getTieInCapitalLinkOptions(
  vendorId: string,
  contractId: string | null,
): Promise<TieInCapitalLinkOption[]> {
  const { facility } = await requireFacility()
  const input = inputSchema.parse({ vendorId, contractId })
  return prisma.contract.findMany({
    where: tieInCapitalTargetWhere({
      facilityId: facility.id,
      vendorId: input.vendorId,
      excludeContractId: input.contractId,
    }),
    select: { id: true, name: true, contractNumber: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 200,
  })
}
