"use server"

import { headers } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { prisma } from "@/lib/db"

export interface MyAccount {
  id: string
  name: string
  email: string
  emailVerified: boolean
}

export async function getMyAccount(): Promise<MyAccount> {
  const session = await getActiveSession(await headers())
  if (!session) {
    throw new Error("Not authenticated")
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, emailVerified: true },
  })
  if (!user) {
    throw new Error("Account not found")
  }

  return user
}
