import type { Prisma } from "@/lib/generated/prisma/client"

export const PRIMARY_MEMBERSHIP_ORDER = [
  { createdAt: "asc" },
  { id: "asc" },
] satisfies Prisma.MemberOrderByWithRelationInput[]

export function primaryMembershipOf(userId: string) {
  return {
    where: { userId },
    orderBy: PRIMARY_MEMBERSHIP_ORDER,
  } satisfies Prisma.MemberFindFirstArgs
}
