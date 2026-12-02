import { Prisma } from "@/lib/generated/prisma/client"

export const PROSPECTIVE_PROPOSAL_KIND = "vendor_proposal"

export function onlyProspectiveProposalRows(): Prisma.PendingContractWhereInput {
  return {
    status: "draft",
    pricingData: { path: ["kind"], equals: PROSPECTIVE_PROPOSAL_KIND },
  }
}

export function excludeProspectiveProposalRows(): Prisma.PendingContractWhereInput {
  return {
    OR: [
      { pricingData: { path: ["kind"], equals: Prisma.AnyNull } },
      { pricingData: { path: ["kind"], not: PROSPECTIVE_PROPOSAL_KIND } },
    ],
  }
}
