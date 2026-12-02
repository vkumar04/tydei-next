import { Prisma } from "@/lib/generated/prisma/client"

export function excludeSpendTargetAlerts(): Prisma.AlertWhereInput {
  return {
    OR: [
      { metadata: { path: ["type"], equals: Prisma.AnyNull } },
      { metadata: { path: ["type"], not: "spend_target" } },
    ],
  }
}

export function onlySpendTargetAlerts(): Prisma.AlertWhereInput {
  return {
    metadata: { path: ["type"], equals: "spend_target" },
  }
}
