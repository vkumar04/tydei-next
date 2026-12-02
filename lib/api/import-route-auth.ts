import { NextResponse } from "next/server"
import { prisma } from "@/lib/db"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { AccessDeniedError } from "@/lib/auth/access-error"

export async function denyUnlessPortalWriter(
  userId: string,
  portal: "facility" | "vendor",
): Promise<NextResponse | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  })
  if (user?.role !== portal) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 })
  }

  const member = await prisma.member.findFirst({
    where: {
      userId,
      organization:
        portal === "facility"
          ? { facility: { isNot: null } }
          : { vendor: { isNot: null } },
    },
    select: { id: true },
  })
  if (!member) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 })
  }
  try {
    await requireCanMutate()
  } catch (err) {
    // redirect-swallow-skip: requireCanMutate THROWS AccessDeniedError and never redirects (documented in lib/actions/auth-permissions.ts) — and a NEXT_REDIRECT escaping a Route Handler is exactly the 303-to-/login failure this helper exists to prevent. Only an access denial becomes a 403; anything else (a DB outage, a bug) propagates rather than masquerading as an authorization result.
    if (!(err instanceof AccessDeniedError)) throw err
    return NextResponse.json(
      { error: "Your access is read-only" },
      { status: 403 },
    )
  }
  return null
}

export async function denyUnlessWriter(userId: string): Promise<NextResponse | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  })
  if (user?.role !== "facility" && user?.role !== "vendor") {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 })
  }
  return denyUnlessPortalWriter(userId, user.role)
}
