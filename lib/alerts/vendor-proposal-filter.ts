import { Prisma } from "@/lib/generated/prisma/client"

export function excludeVendorProposalAlerts(): Prisma.AlertWhereInput {
  return {
    OR: [
      { metadata: { path: ["type"], equals: Prisma.AnyNull } },
      { metadata: { path: ["type"], not: "vendor_proposal" } },
    ],
  }
}

export function onlyVendorProposalAlerts(): Prisma.AlertWhereInput {
  return {
    metadata: { path: ["type"], equals: "vendor_proposal" },
  }
}
